package com.a406.ddib.ticketing.domain.venue.model.entity;

import com.a406.ddib.ticketing.global.model.entity.BaseTimeEntity;
import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "venue")
public class Venue extends BaseTimeEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "venue_id")
    private Long id;

    private String name;

    private String address;

    private int capacity;

    @Builder(access = AccessLevel.PRIVATE)
    private Venue(String name, String address, int capacity) {
        this.name = name;
        this.address = address;
        this.capacity = capacity;
    }

    public static Venue create(String name, String address, int capacity) {
        return Venue.builder()
                .name(name)
                .address(address)
                .capacity(capacity)
                .build();
    }
}
