import { render, screen, within } from '@testing-library/react'
import Chart, { type ChartSeries } from './Chart'

const line = (
  id: string,
  ys: (number | null)[],
  extra: Partial<ChartSeries> = {},
): ChartSeries => ({
  id,
  label: id,
  points: ys.map((y, x) => ({ x, y })),
  ...extra,
})

function seriesPaths(id: string) {
  return document.querySelectorAll(`[data-series="${id}"] path`)
}

describe('Chart', () => {
  it('is a figure named by its title, with axis titles', () => {
    render(
      <Chart
        title="Leverage ratio"
        xLabel="Rear wheel travel (mm)"
        yLabel="Leverage ratio"
        series={[line('a', [3, 2.8, 2.6])]}
      />,
    )

    const figure = screen.getByRole('figure', { name: 'Leverage ratio' })
    expect(within(figure).getByText('Rear wheel travel (mm)')).toBeInTheDocument()
    expect(within(figure).getAllByText('Leverage ratio').length).toBeGreaterThan(1)
  })

  it('draws a series with nulls as separate path segments', () => {
    render(
      <Chart
        title="Gaps"
        xLabel="x"
        yLabel="y"
        series={[line('a', [1, 2, null, null, 3, 4, null, 5, 6])]}
      />,
    )

    expect(seriesPaths('a')).toHaveLength(3)
  })

  it('draws an unbroken series as one path', () => {
    render(<Chart title="Solid" xLabel="x" yLabel="y" series={[line('a', [1, 2, 3])]} />)

    expect(seriesPaths('a')).toHaveLength(1)
  })

  it('skips a lone point between gaps, which has no segment to draw', () => {
    render(
      <Chart
        title="Lone"
        xLabel="x"
        yLabel="y"
        series={[line('a', [1, 2, null, 3, null, 4, 5])]}
      />,
    )

    expect(seriesPaths('a')).toHaveLength(2)
  })

  it('places the current-travel marker at its x value', () => {
    const series = [line('a', [0, 10, 20, 30, 40])]
    const { rerender } = render(
      <Chart
        title="M"
        xLabel="x"
        yLabel="y"
        series={series}
        marker={{ x: 1, label: 'Current travel 1 mm' }}
      />,
    )
    const at = () =>
      Number(
        screen
          .getByRole('img', { name: /current travel/i })
          .querySelector('line')
          ?.getAttribute('x1'),
      )
    const first = at()

    rerender(
      <Chart
        title="M"
        xLabel="x"
        yLabel="y"
        series={series}
        marker={{ x: 3, label: 'Current travel 3 mm' }}
      />,
    )

    expect(at()).toBeGreaterThan(first)
    expect(screen.getByRole('img', { name: 'Current travel 3 mm' })).toBeInTheDocument()
  })

  it('shows a legend naming each labelled series, with bold and faint styles', () => {
    render(
      <Chart
        title="Overlay"
        xLabel="x"
        yLabel="y"
        series={[
          line('a', [1, 2], { label: 'Low', emphasis: 'bold' }),
          line('b', [2, 3], { label: 'High', emphasis: 'faint' }),
        ]}
        legend
      />,
    )

    const legend = screen.getByRole('list', { name: /legend/i })
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Low', 'High'])
    const width = (id: string) => Number(seriesPaths(id)[0]?.getAttribute('stroke-width'))
    expect(width('a')).toBeGreaterThan(width('b'))
  })

  it('draws series with different tones in different colours, matched by their legend swatches', () => {
    render(
      <Chart
        title="Cogs"
        xLabel="x"
        yLabel="y"
        series={[line('a', [1, 2], { tone: 0 }), line('b', [2, 3], { tone: 1 })]}
        legend
      />,
    )

    const style = (id: string) =>
      document.querySelector(`[data-series="${id}"]`)?.getAttribute('class')
    const swatches = within(screen.getByRole('list', { name: /legend/i }))
      .getAllByRole('listitem')
      .map((li) => li.querySelector('span')?.className)
    expect(style('a')).toBeTruthy()
    expect(style('a')).not.toEqual(style('b'))
    expect(swatches[0]).not.toEqual(swatches[1])
  })

  it('has no legend unless asked for', () => {
    render(<Chart title="Plain" xLabel="x" yLabel="y" series={[line('a', [1, 2])]} />)

    expect(screen.queryByRole('list', { name: /legend/i })).not.toBeInTheDocument()
  })
})
