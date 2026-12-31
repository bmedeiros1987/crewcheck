/**
 * Reajustes anuais da CCT/ACT LATAM 2025-2027 (comissários e pilotos).
 *
 * Para um novo INPC basta acrescentar UMA linha nesta tabela: tarifas de KM,
 * reserva, sobreaviso, hora excedente, pisos e diária nacional derivam dela.
 * - `inpcBasisPoints`: INPC acumulado em 12 meses até novembro (4,89% = 489).
 * - `salaryShare`: parte do INPC que a CCT aplica a salários e variáveis.
 */
export const ACT_INDEXATION = Object.freeze([
  Object.freeze({ from: '2025-12', to: '2026-11', inpcBasisPoints: 418, salaryShare: 50,
    source: 'https://ftp.ibge.gov.br/Precos_Indices_de_Precos_ao_Consumidor/IPCA/Fasciculo_Indicadores_IBGE/2025/ipca-inpc_202511caderno.pdf' }),
  // CCT 2.2.2, 2.3, 2.4.1, 3.2.7, 3.2.8 e 3.2.15: INPC integral de dez/2025 a nov/2026.
  Object.freeze({ from: '2026-12', to: '2027-11', inpcBasisPoints: 489, salaryShare: 100,
    source: 'https://servicodados.ibge.gov.br/api/v3/agregados/1736/periodos/202611/variaveis/2292?localidades=N1[all]' }),
]);
export type ActIndexationStep = (typeof ACT_INDEXATION)[number];

export const salaryBasisPoints = (step: ActIndexationStep) => step.inpcBasisPoints * step.salaryShare / 100;
export const percentLabel = (basisPoints: number) => (basisPoints / 100).toFixed(2).replace('.', ',') + '%';

/** Reajustes já em vigor no mês, do mais antigo ao atual. Null fora da vigência. */
export function actIndexationAt(month: string): readonly ActIndexationStep[] | null {
  const index = ACT_INDEXATION.findIndex(step => /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= step.from && month <= step.to);
  return index < 0 ? null : ACT_INDEXATION.slice(0, index + 1);
}
/** Fração exata acumulada; o arredondamento fica com quem apresenta o valor. */
export function salaryIndexFraction(steps: readonly ActIndexationStep[]) {
  return steps.reduce((value, step) => ({
    numerator: value.numerator * BigInt(10000 + salaryBasisPoints(step)), denominator: value.denominator * 10000n,
  }), { numerator: 1n, denominator: 1n });
}
