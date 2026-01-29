package com.a406.ddib.payment.domain.payment.service;

import com.a406.ddib.payment.domain.payment.dto.PaymentConfirmRequest;
import com.a406.ddib.payment.domain.payment.dto.PaymentConfirmResponse;
import com.a406.ddib.payment.domain.payment.entity.Payment;
import com.a406.ddib.payment.domain.payment.entity.PaymentStatus;
import com.a406.ddib.payment.domain.payment.event.PaymentEventPublisher;
import com.a406.ddib.payment.domain.payment.event.PaymentInvalidatedReason;
import com.a406.ddib.payment.domain.payment.exception.PaymentErrorCode;
import com.a406.ddib.payment.domain.payment.exception.PaymentException;
import com.a406.ddib.payment.domain.payment.pg.PaymentPgClient;
import com.a406.ddib.payment.domain.payment.pg.PgConfirmResult;
import com.a406.ddib.payment.domain.payment.repository.PaymentRepository;
import java.time.Clock;
import java.time.Instant;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class PaymentConfirmService {

	private final PaymentRepository paymentRepository;
	private final PaymentPgClient paymentPgClient;
	private final PaymentEventPublisher paymentEventPublisher;
	private final PaymentTokenValidator paymentTokenValidator;
	private final Clock clock;

	@Transactional(noRollbackFor = PaymentException.class)
	public PaymentConfirmResponse confirm(PaymentConfirmRequest request) {
		Payment payment = paymentRepository.findByOrderId(request.orderId())
			.orElseThrow(() -> new PaymentException(PaymentErrorCode.ORDER_NOT_FOUND));
		return confirmInternal(payment, request.paymentKey(), request.amount());
	}

	private PaymentConfirmResponse confirmInternal(Payment payment, String paymentKey, Integer amount) {
		if (payment.getStatus() == PaymentStatus.SUCCESS) {
			return PaymentConfirmResponse.from(payment, true);
		}
		if (payment.getStatus() != PaymentStatus.READY) {
			throw new PaymentException(PaymentErrorCode.ORDER_NOT_CONFIRMABLE);
		}
		Instant now = Instant.now(clock);
		if (amount == null || payment.getAmount() != amount) {
			markInvalidated(payment, PaymentInvalidatedReason.INVALID_AMOUNT);
			throw new PaymentException(PaymentErrorCode.INVALID_AMOUNT);
		}
		try {
			paymentTokenValidator.validateForPayment(payment);
		} catch (PaymentException exception) {
			if (exception.getErrorCode() == PaymentErrorCode.TOKEN_EXPIRED) {
				markInvalidated(payment, PaymentInvalidatedReason.TOKEN_EXPIRED);
				throw exception;
			}
			if (exception.getErrorCode() == PaymentErrorCode.TOKEN_MISMATCH) {
				markInvalidated(payment, PaymentInvalidatedReason.TOKEN_MISMATCH);
				throw exception;
			}
			throw exception;
		}

		PgConfirmResult pgResult = paymentPgClient.confirm(paymentKey, payment.getOrderId(), payment.getAmount());
		if (!pgResult.success()) {
			payment.markFailed(pgResult.errorMessage(), now);
			paymentRepository.save(payment);
			paymentEventPublisher.publishPaymentFailed(payment, pgResult.errorMessage());
			throw new PaymentException(PaymentErrorCode.PG_ERROR);
		}

		Instant approvedAt = pgResult.approvedAt() != null ? pgResult.approvedAt() : now;
		payment.markSuccess(paymentKey, pgResult.method(), approvedAt);
		Payment saved = paymentRepository.save(payment);
		paymentEventPublisher.publishPaymentSucceeded(saved);
		return PaymentConfirmResponse.from(saved, false);
	}

	private void markInvalidated(Payment payment, PaymentInvalidatedReason reason) {
		payment.markInvalidated(reason.name(), Instant.now(clock));
		paymentRepository.save(payment);
		paymentEventPublisher.publishPaymentInvalidated(payment, reason);
	}
}
