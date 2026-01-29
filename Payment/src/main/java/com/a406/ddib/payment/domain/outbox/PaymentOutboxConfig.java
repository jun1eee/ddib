package com.a406.ddib.payment.domain.outbox;

import com.a406.ddib.payment.domain.payment.event.PaymentEventType;
import com.a406.ddib.payment.global.outbox.config.OutboxEventTypeRegistrar;
import org.springframework.stereotype.Component;

@Component
public class PaymentOutboxConfig extends OutboxEventTypeRegistrar {

	@Override
	@SuppressWarnings("unchecked")
	protected Class<? extends Enum<?>>[] getEventTypeClasses() {
		return new Class[]{PaymentEventType.class};
	}
}
