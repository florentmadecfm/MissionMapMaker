import { defineConfig } from 'vitest/config'

// Lot H6 : l'évaluation avec un vrai fournisseur — jamais lancée par
// « npm test » (chaque lancement coûte des appels). Voir conops.eval.ts.
export default defineConfig({
  test: {
    include: ['eval/**/*.eval.ts'],
    environment: 'node',
    setupFiles: ['./eval/setup.ts'],
    testTimeout: 20 * 60 * 1000,
    hookTimeout: 60 * 1000,
  },
})
