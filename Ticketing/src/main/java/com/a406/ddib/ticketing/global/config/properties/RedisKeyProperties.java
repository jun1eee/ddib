package com.a406.ddib.ticketing.global.config.properties;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "spring.data.redis")
public record RedisKeyProperties(
        String refresh,
        String blacklist
) {
}
