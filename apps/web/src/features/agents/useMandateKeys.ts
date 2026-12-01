import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import type { components } from "@/api/schema";
import { toApiError } from "./useAgents";

export type MandateKey = components["schemas"]["MandateKeyResponse"];
export type CreatedMandateKey = components["schemas"]["CreatedMandateKeyResponse"];

export const mandateKeysQueryKey = (mandateId: string) => ["mandates", mandateId, "keys"] as const;

export function useMandateKeys(mandateId: string) {
  return useQuery({
    queryKey: mandateKeysQueryKey(mandateId),
    queryFn: async (): Promise<MandateKey[]> => {
      const { data, error } = await api.GET("/v1/mandates/{mandateId}/keys", { params: { path: { mandateId } } });
      if (!data) throw toApiError(error);
      return data;
    },
  });
}

export function useCreateMandateKey(mandateId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (label: string | undefined): Promise<CreatedMandateKey> => {
      const { data, error } = await api.POST("/v1/mandates/{mandateId}/keys", {
        params: { path: { mandateId } },
        body: label ? { label } : {},
      });
      if (!data) throw toApiError(error);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: mandateKeysQueryKey(mandateId) }),
  });
}

export function useRevokeMandateKey(mandateId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (keyId: string): Promise<MandateKey> => {
      const { data, error } = await api.POST("/v1/mandates/{mandateId}/keys/{keyId}/revoke", {
        params: { path: { mandateId, keyId } },
      });
      if (!data) throw toApiError(error);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: mandateKeysQueryKey(mandateId) }),
  });
}
