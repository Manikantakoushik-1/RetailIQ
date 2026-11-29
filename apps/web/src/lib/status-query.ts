import { useQuery } from '@tanstack/react-query'
import { fetchServiceStatus } from './api'
export const API_BASE = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8001/api/v1'
export function useServiceStatus() {
  return useQuery({
    queryKey: ['service-status', API_BASE],
    queryFn: ({ signal }) => fetchServiceStatus(API_BASE, signal),
    retry: false,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
}
