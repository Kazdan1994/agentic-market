import { useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { components } from "@/api/schema";
import { toApiError } from "./useAgents";

export type ActivityEntry = components["schemas"]["ActivityEntryResponse"];

export const mandateActivityQueryKey = (mandateId: string) => ["mandates", mandateId, "activity"] as const;

/** Every call made with the agent's keys, newest first. */
export function useMandateActivity(mandateId: string) {
  return useQuery({
    queryKey: mandateActivityQueryKey(mandateId),
    queryFn: async (): Promise<ActivityEntry[]> => {
      const { data, error } = await api.GET("/v1/mandates/{mandateId}/activity", { params: { path: { mandateId } } });
      if (!data) throw toApiError(error);
      return data;
    },
  });
}
