package com.a406.ddib.ticketing.global.docs.annotation;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface ApiDoc {
    String summary();
    String description() default "";
    Class<?> responseSchema() default Void.class;
    String responseExample() default "";
    String successStatus() default "200";
}
