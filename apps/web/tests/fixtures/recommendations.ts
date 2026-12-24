import { demoDataset, fixture } from './live-data.ts'
export const modelId = 'b'.repeat(64)
export const modelFixture = {
  model: {
    model_id: modelId,
    plan: {
      start: '2025-10-01',
      cutoff: '2025-11-01',
      observed_through: '2025-12-01',
      data_kind: 'synthetic',
    },
    baskets: 135,
    products: 15,
    pairs: 30,
    test: {
      customers: 123,
      cold_start: 3,
      ranking: { hit_rate: 0.9, recall: 0.8, precision: 0.2, ndcg: 0.7 },
      popularity: { hit_rate: 0.4, recall: 0.3, precision: 0.1, ndcg: 0.25 },
    },
  },
}
export function recFixture(url: URL): unknown {
  if (url.pathname.endsWith('/recommendations/model')) return modelFixture
  if (url.pathname.endsWith('/recommendations/rank')) {
    const seed = url.searchParams.get('product_id'),
      customer = url.searchParams.get('customer_id')
    return {
      model_id: modelId,
      dataset_slug: demoDataset.slug,
      as_of: '2025-12-01',
      mode: seed ? 'product' : customer ? 'personalized' : 'popular',
      items: [
        {
          product_id: seed ? '2' : '1',
          name: seed ? 'Coffee filters' : 'Pour-over brewer',
          category: 'Coffee',
          support: 0.4,
          score: seed || customer ? 0.5 : 0,
          affinity:
            seed || customer
              ? {
                  source_id: seed ?? '3',
                  cooccurrences: 20,
                  support: 0.15,
                  confidence: 0.5,
                  lift: 1.25,
                }
              : null,
        },
      ],
    }
  }
  return fixture(url)
}
