package com.seating.venue.draft;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.draft.VenueDraftContracts.BatchObjects;
import com.seating.venue.draft.VenueDraftContracts.BatchPreview;
import com.seating.venue.model.VenueBatchLayout;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class VenueDraftRequestCapacityTest {
    @Test
    void springMvcAndJacksonDeliverAllTwoThousandSelectedIdsToTheService() throws Exception {
        AtomicReference<BatchObjects> received = new AtomicReference<>();
        VenueDraftService service = new VenueDraftService(null, null, null, null) {
            @Override
            public BatchPreview previewBatch(String eventId, String draftId, String actor, BatchObjects request) {
                received.set(request);
                return null;
            }
        };
        var mvc = MockMvcBuilders.standaloneSetup(new VenueDraftController(service, null, null, null)).build();
        List<String> ids = IntStream.range(0, 2000).mapToObj(index -> "object-" + index).toList();
        BatchObjects request = new BatchObjects("BatchObjects", "move", 3L, new VenueBatchLayout.Input(
                VenueBatchLayout.Mode.MOVE, ids, 1.0, 1.0, 0.0, null, null, null, null, null, null));

        mvc.perform(post("/api/v2/events/event/scene-drafts/draft/batch-preview")
                        .principal(() -> "editor")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(new ObjectMapper().writeValueAsBytes(request)))
                .andExpect(status().isOk());

        assertThat(received.get()).isEqualTo(request);
    }
}
