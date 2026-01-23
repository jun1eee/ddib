package com.a406.ddib.ticketing.global.model;

import lombok.Builder;
import lombok.Getter;

import java.time.LocalDateTime;

@Getter
@Builder
public class UserVO {
    String userId;
    String phoneNumber;
    String name;
    LocalDateTime createdAt;


}
