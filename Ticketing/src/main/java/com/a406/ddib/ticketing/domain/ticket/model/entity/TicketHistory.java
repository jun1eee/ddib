package com.a406.ddib.ticketing.domain.ticket.model.entity;

import com.a406.ddib.ticketing.global.model.entity.BaseTimeEntity;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.LocalDateTime;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "ticket_history")
public class TicketHistory extends BaseTimeEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "ticket_history_id")
    private Long id;

    @Column(name = "ticket_id", nullable = false)
    private Long ticketId;

    @Enumerated(EnumType.STRING)
    @Column(name = "event_type", nullable = false, length = 50)
    private TicketHistoryEventType eventType;

    @Column(name = "occurred_at", nullable = false)
    private LocalDateTime occurredAt;

    @Column(name = "correlation_id", nullable = false, length = 64)
    private String correlationId;

    @Column(name = "from_user_id", nullable = false)
    private Long fromUserId;

    @Column(name = "to_user_id", nullable = false)
    private Long toUserId;

    @Column(name = "from_payment_id", nullable = false)
    private Long fromPaymentId;

    @Column(name = "to_payment_id", nullable = false)
    private Long toPaymentId;

    @Column(name = "status_snapshot", nullable = false, columnDefinition = "TEXT")
    private String statusSnapshot;

    @Column(name = "ref_swap_id")
    private Long refSwapId;

    @Column(name = "ref_payment_id")
    private Long refPaymentId;

    @Builder(access = AccessLevel.PRIVATE)
    private TicketHistory(Long ticketId,
                          TicketHistoryEventType eventType,
                          LocalDateTime occurredAt,
                          String correlationId,
                          Long fromUserId,
                          Long toUserId,
                          Long fromPaymentId,
                          Long toPaymentId,
                          String statusSnapshot,
                          Long refSwapId,
                          Long refPaymentId) {
        this.ticketId = ticketId;
        this.eventType = eventType;
        this.occurredAt = occurredAt;
        this.correlationId = correlationId;
        this.fromUserId = fromUserId;
        this.toUserId = toUserId;
        this.fromPaymentId = fromPaymentId;
        this.toPaymentId = toPaymentId;
        this.statusSnapshot = statusSnapshot;
        this.refSwapId = refSwapId;
        this.refPaymentId = refPaymentId;
    }

    // SWAP 이벤트 생성용 팩토리 메소드 (결제 ID 포함)
    public static TicketHistory createSwap(String correlationId,
                                           Long ticketId,
                                           Long fromUserId,
                                           Long toUserId,
                                           Long fromPaymentId,
                                           Long toPaymentId,
                                           String statusSnapshot,
                                           Long refSwapId,
                                           LocalDateTime occurredAt) {
        return TicketHistory.builder()
                .eventType(TicketHistoryEventType.SWAP)
                .correlationId(correlationId)
                .ticketId(ticketId)
                .fromUserId(fromUserId)
                .toUserId(toUserId)
                .fromPaymentId(fromPaymentId)
                .toPaymentId(toPaymentId)
                .statusSnapshot(statusSnapshot)
                .refSwapId(refSwapId)
                .refPaymentId(null)
                .occurredAt(occurredAt)
                .build();
    }
}
