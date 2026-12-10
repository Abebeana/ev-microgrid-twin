import { useMemo } from 'react'

export function useChartDomain(values: (number | null)[]) {
  const available = values.filter((value): value is number => value != null && Number.isFinite(value))
  const dataMin = available.length ? Math.min(...available) : 0
  const dataMax = available.length ? Math.max(...available) : 1
  return useMemo(() => {
    const magnitude = Math.max(Math.abs(dataMin), Math.abs(dataMax), 0.01)
    const step = 10 ** Math.floor(Math.log10(magnitude)) / 2
    return { min: Math.floor(dataMin / step) * step, max: Math.ceil(dataMax / step) * step }
  }, [dataMin, dataMax])
}
