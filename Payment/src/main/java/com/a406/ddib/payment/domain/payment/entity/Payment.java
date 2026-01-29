package com.a406.ddib.payment.domain.payment.entity;

import com.a406.ddib.payment.domain.payment.exception.PaymentErrorCode;
import com.a406.ddib.payment.domain.payment.exception.PaymentException;
import com.a406.ddib.payment.global.entity.BaseTimeEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Getter
@Entity
@Table(name = "payment")
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Payment extends BaseTimeEntity {

	@Id
	@GeneratedValue(strategy = GenerationType.IDENTITY)
	@Column(name = "payment_id")
	private Long id;

	@Column(name = "payment_token", nullable = false, unique = true, length = 100)
	private String tokenId;

	@Column(name = "order_id", nullable = false, unique = true, length = 64)
	private String orderId;

	@Column(name = "payment_key", unique = true, length = 200)
	private String paymentKey;

	@Column(name = "user_id", nullable = false)
	private Long userId;

	@Column(name = "performance_id")
	private Long performanceId;

	@Column(name = "option_id", nullable = false)
	private Long optionId;

	@Convert(converter = SeatLabelsJsonConverter.class)
	@Column(name = "seat_labels", nullable = false, columnDefinition = "json")
	private List<String> seatIds = new ArrayList<>();

	@Column(name = "amount", nullable = false)
	private int amount;

	@Column(name = "method", length = 20)
	private String method;

	@Enumerated(EnumType.STRING)
	@Column(name = "status", nullable = false, length = 20)
	private PaymentStatus status;

	@Column(name = "cancel_amount")
	private Integer cancelAmount;

	@Column(name = "cancel_reason", length = 200)
	private String cancelReason;

	@Column(name = "fail_reason", length = 500)
	private String failReason;

	@Column(name = "paid_at")
	private Instant approvedAt;

	@Column(name = "failed_at")
	private Instant failedAt;

	@Column(name = "canceled_at")
	private Instant canceledAt;

	@Builder(access = AccessLevel.PRIVATE)
	private Payment(
		String tokenId,
		String orderId,
		String paymentKey,
		Long userId,
		Long performanceId,
		Long optionId,
		List<String> seatIds,
		int amount,
		String method,
		PaymentStatus status,
		Integer cancelAmount,
		String cancelReason,
		String failReason,
		Instant approvedAt,
		Instant failedAt,
		Instant canceledAt
	) {
		this.tokenId = tokenId;
		this.orderId = orderId;
		this.paymentKey = paymentKey;
		this.userId = userId;
		this.performanceId = performanceId;
		this.optionId = optionId;
		if (seatIds != null) {
			this.seatIds.addAll(seatIds);
		}
		this.amount = amount;
		this.method = method;
		this.status = status;
		this.cancelAmount = cancelAmount;
		this.cancelReason = cancelReason;
		this.failReason = failReason;
		this.approvedAt = approvedAt;
		this.failedAt = failedAt;
		this.canceledAt = canceledAt;
	}

	public static Payment createReady(
		String tokenId,
		String orderId,
		Long userId,
		Long performanceId,
		Long optionId,
		List<String> seatIds,
		int amount
	) {
		if (seatIds == null || seatIds.isEmpty()) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		return Payment.builder()
			.tokenId(tokenId)
			.orderId(orderId)
			.userId(userId)
			.performanceId(performanceId)
			.optionId(optionId)
			.seatIds(seatIds)
			.amount(amount)
			.status(PaymentStatus.READY)
			.build();
	}

	public void markSuccess(String paymentKey, String method, Instant approvedAt) {
		if (paymentKey == null || paymentKey.isBlank()) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		if (approvedAt == null) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		this.paymentKey = paymentKey;
		this.method = method;
		this.approvedAt = approvedAt;
		this.status = PaymentStatus.SUCCESS;
		this.failedAt = null;
		this.failReason = null;
	}

	public void markFailed(String failReason, Instant failedAt) {
		this.failReason = failReason;
		this.failedAt = failedAt;
		this.status = PaymentStatus.FAILED;
	}

	public void markInvalidated(String reason, Instant invalidatedAt) {
		this.failReason = reason;
		this.failedAt = invalidatedAt;
		this.status = PaymentStatus.INVALIDATED;
	}

	public void markExpired(Instant expiredAt) {
		this.failedAt = expiredAt;
		this.status = PaymentStatus.EXPIRED;
	}

	public void markCanceled(int cancelAmount, String cancelReason, Instant canceledAt) {
		if (this.status != PaymentStatus.SUCCESS) {
			throw new PaymentException(PaymentErrorCode.ORDER_NOT_CONFIRMABLE);
		}
		if (cancelAmount <= 0 || cancelAmount > this.amount) {
			throw new PaymentException(PaymentErrorCode.INVALID_AMOUNT);
		}
		if (canceledAt == null) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		this.cancelAmount = cancelAmount;
		this.cancelReason = cancelReason;
		this.canceledAt = canceledAt;
		this.status = PaymentStatus.CANCELED;
	}

	public void swapSeatId(String removeSeatId, String addSeatId) {
		if (removeSeatId == null || addSeatId == null) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		List<String> updated = new ArrayList<>(this.seatIds);
		boolean removed = updated.remove(removeSeatId);
		if (!removed) {
			throw new PaymentException(PaymentErrorCode.INVALID_REQUEST);
		}
		if (!updated.contains(addSeatId)) {
			updated.add(addSeatId);
		}
		this.seatIds = updated;
	}

	@Override
	public boolean equals(Object o) {
		if (this == o) {
			return true;
		}
		if (o == null || getClass() != o.getClass()) {
			return false;
		}
		Payment payment = (Payment) o;
		return Objects.equals(id, payment.id);
	}

	@Override
	public int hashCode() {
		return Objects.hash(id);
	}
}
