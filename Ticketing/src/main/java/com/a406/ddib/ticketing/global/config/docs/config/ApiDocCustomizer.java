package com.a406.ddib.ticketing.global.config.docs.config;

import com.a406.ddib.ticketing.global.config.docs.annotation.ApiDoc;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;

import io.swagger.v3.oas.models.Operation;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.responses.ApiResponses;

@Component
public class ApiDocCustomizer implements OperationCustomizer {

    @Override
    public Operation customize(Operation operation, HandlerMethod handlerMethod) {
        ApiDoc apiDoc = org.springframework.core.annotation.AnnotatedElementUtils.findMergedAnnotation(handlerMethod.getMethod(), ApiDoc.class);
        if (apiDoc == null) {
            return operation;
        }

        operation.setSummary(apiDoc.summary());
        if (!apiDoc.description().isEmpty()) {
            operation.setDescription(apiDoc.description());
        }

        ApiResponses responses = operation.getResponses();
        if (responses == null) {
            responses = new ApiResponses();
            operation.setResponses(responses);
        }

        ApiResponse successResponse = new ApiResponse().description("Successful Operation");
        
        // If schema or example is provided
        if (apiDoc.responseSchema() != Void.class || !apiDoc.responseExample().isEmpty()) {
            Content content = new Content();
            MediaType mediaType = new MediaType();
            
            // Note: Schema generation programmatically from Class is complex in OperationCustomizer without SpringDoc helper.
            // For now, we rely on standard Schema annotation or improvement. 
            // However, we can set the Example if provided string.
            if (!apiDoc.responseExample().isEmpty()) {
                mediaType.setExample(apiDoc.responseExample());
            }

            content.addMediaType("application/json", mediaType);
            successResponse.setContent(content);
        }

        responses.addApiResponse(apiDoc.successStatus(), successResponse);

        return operation;
    }
}
