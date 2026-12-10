import { useApiClient } from "../../../hooks/useApiClient";
import type { GetReviewResultItemsResponse } from "../types";
export function useReviewPrintResults(jobId: string | null) {
  return useApiClient().useQuery<GetReviewResultItemsResponse>(
    jobId
      ? "/review-jobs/" + jobId + "/results/items?includeAllChildren=true"
      : null
  );
}
