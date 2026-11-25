import { GENERIC_TRAIL } from '../test/genericTrail'
import { PASTED_TABLE } from '../test/geometryTable'
import { DEFAULT_DRIVETRAIN } from './convert'
import {
  applyGeometryTable,
  columnLabel,
  editCell,
  parseGeometryTable,
  type GeometryTable,
} from './geometryTable'

function parsed(): GeometryTable {
  const table = parseGeometryTable(PASTED_TABLE)
  if (!table) throw new Error('No table')
  return table
}

function row(table: GeometryTable, label: string) {
  const found = table.rows.find((r) => r.label === label)
  if (!found) throw new Error(`No row ${label}`)
  return found
}

describe('parseGeometryTable', () => {
  it('takes a column per size and wheel from the header and the Wheel Size row', () => {
    const table = parsed()
    expect(table.columns).toEqual([
      { size: 'XS', wheel: '27.5"' },
      { size: 'S', wheel: '27.5"' },
      { size: 'M', wheel: '29"' },
      { size: 'M', wheel: '27.5"' },
      { size: 'L', wheel: '29"' },
      { size: 'L', wheel: '27.5"' },
      { size: 'XL', wheel: '29"' },
      { size: 'XL', wheel: '27.5"' },
    ])
    expect(table.columns.map((_, i) => columnLabel(table, i))).toEqual([
      'XS',
      'S',
      'M · 29"',
      'M · 27.5"',
      'L · 29"',
      'L · 27.5"',
      'XL · 29"',
      'XL · 27.5"',
    ])
  })

  it('takes a row with a value per column as it is', () => {
    const table = parsed()
    const exact = (label: string) => {
      const r = row(table, label)
      expect(r.uncertain).toBe(false)
      return r.cells
    }
    expect(exact('Wheel Size')).toEqual([
      '27.5"',
      '27.5"',
      '29"',
      '27.5"',
      '29"',
      '27.5"',
      '29"',
      '27.5"',
    ])
    expect(exact('Reach')).toEqual(['382', '407', '434', '430', '459', '452', '483', '475'])
    expect(exact('HTT Horizontal Top Tube')).toEqual([
      '537',
      '567',
      '607',
      '597',
      '637',
      '627',
      '667',
      '657',
    ])
    expect(exact('WB Wheelbase')).toEqual([
      '1122',
      '1152',
      '1188',
      '1184',
      '1218',
      '1215',
      '1249',
      '1247',
    ])
    expect(exact('SOH Standover')).toEqual(['799', '788', '802', '784', '797', '782', '789', '785'])
    expect(exact('FC Front Centre Length')).toEqual([
      '703',
      '727',
      '760',
      '754',
      '785',
      '781',
      '810',
      '807',
    ])
  })

  it('maps rows by abbreviation or name, listing the rest as not used', () => {
    const table = parsed()
    expect(Object.fromEntries(table.rows.map((r) => [r.label, r.field]))).toEqual({
      'Wheel Size': 'rims',
      'Travel (mm front/mm rear)': 'travel',
      Reach: 'reach',
      Stack: 'stack',
      'HTA Head Tube Angle': 'headAngle',
      'ST Seat Tube Length': 'seatTubeLength',
      'STA Effective Seat Tube Angle': 'seatAngle',
      'RC Rear Centre Length': 'chainstayLength',
      'BB Bottom Bracket Rise/Drop': 'bbDrop',
      'BBH Bottom Bracket Height': 'bbHeight',
      'HTT Horizontal Top Tube': 'effectiveTopTube',
      'WB Wheelbase': 'wheelbase',
      'SOH Standover': null,
      'HT Head Tube Length': 'headTubeLength',
      'Stem Length': null,
      'Crank Length': null,
      'FC Front Centre Length': 'frontCentre',
      'FL Fork Length': 'axleToCrown',
    })
    expect(table.unused).toEqual([
      'Travel (mm front/mm rear): rear',
      'SOH Standover',
      'Stem Length',
      'Crank Length',
    ])
  })

  it('matches labels by name in any case, and without abbreviations', () => {
    const table = parseGeometryTable(
      [
        'Size\tS\tM',
        'HEAD TUBE ANGLE\t65\t65',
        'chainstay length\t430\t435',
        'Seat angle (effective)\t77\t77',
        'Fork Travel\t150\t160',
        'Rear Travel\t140\t150',
        'BB drop\t30\t32',
      ].join('\n'),
    )!
    expect(table.columns.map((c) => c.size)).toEqual(['S', 'M'])
    expect(table.rows.map((r) => r.field)).toEqual([
      'headAngle',
      'chainstayLength',
      'seatAngle',
      'travel',
      null,
      'bbDrop',
    ])
    // A "Drop" label's positive value is already a drop.
    expect(table.rows.at(-1)!.cells).toEqual(['30', '32'])
  })

  it('reads a "Rise/Drop" label’s negative value as a drop', () => {
    const bb = row(parsed(), 'BB Bottom Bracket Rise/Drop')
    expect(bb.cells[2]).toBe('33') // M · 29": −33 rise/drop
    expect(bb.cells[3]).toBe('12') // M · 27.5": −12
    expect(bb.cells.every((c) => c === '12' || c === '33')).toBe(true)
  })

  it('spreads merged cells over the columns of their size when there is a Wheel Size row', () => {
    const table = parsed()
    // A value on its own line covers both wheel sizes of M, L and XL.
    expect(row(table, 'ST Seat Tube Length').cells).toEqual([
      '380',
      '405',
      '435',
      '435',
      '470',
      '470',
      '510',
      '510',
    ])
    expect(row(table, 'STA Effective Seat Tube Angle').cells).toEqual([
      '75.4',
      '75',
      '74.5',
      '74.5',
      '74.1',
      '74.1',
      '73.7',
      '73.6',
    ])
    expect(row(table, 'RC Rear Centre Length').cells).toEqual([
      '420',
      '425',
      '430',
      '430',
      '435',
      '435',
      '440',
      '440',
    ])
  })

  it('flags every row that needed merged cells expanding as uncertain', () => {
    const table = parsed()
    const uncertain = table.rows.filter((r) => r.uncertain).map((r) => r.label)
    expect(uncertain).toEqual([
      'Travel (mm front/mm rear)',
      'Stack',
      'HTA Head Tube Angle',
      'ST Seat Tube Length',
      'STA Effective Seat Tube Angle',
      'RC Rear Centre Length',
      'BB Bottom Bracket Rise/Drop',
      'BBH Bottom Bracket Height',
      'HT Head Tube Length',
      'Stem Length',
      'Crank Length',
      'FL Fork Length',
    ])
    // Whatever the guess, every column gets a value.
    for (const r of table.rows) expect(r.cells.every((c) => c !== null)).toBe(true)
  })

  it('spreads values evenly over the sizes without a Wheel Size row', () => {
    const table = parseGeometryTable('\tS\tM\tL\tXL\nST\t\n400\n450')!
    expect(table.rows[0]!.cells).toEqual(['400', '400', '450', '450'])
    expect(table.rows[0]!.uncertain).toBe(true)
  })

  it('finds no table in text without a header of sizes', () => {
    expect(parseGeometryTable('')).toBeNull()
    expect(parseGeometryTable('just some words')).toBeNull()
  })
})

describe('applyGeometryTable', () => {
  const GEOMETRY = {
    ...GENERIC_TRAIL,
    fork: { ...GENERIC_TRAIL.fork, travel: 140 },
    published: { trail: 120, wheelbase: 1200 },
    drivetrain: DEFAULT_DRIVETRAIN,
  }

  it('sets the frame, fork, published numbers, rims and size from the chosen column', () => {
    const table = parsed()
    const m29 = table.columns.findIndex((_, i) => columnLabel(table, i) === 'M · 29"')
    const { geometry, size } = applyGeometryTable(GEOMETRY, table, m29)
    expect(size).toBe('M')
    expect(geometry.frame).toMatchObject({
      reach: 434,
      seatTubeLength: 435,
      seatAngle: 74.5,
      chainstayLength: 430,
      bbDrop: 33,
    })
    expect(geometry.published).toEqual({
      trail: 120,
      wheelbase: 1188,
      effectiveTopTube: 607,
      frontCentre: 760,
      bbHeight: 340,
    })
    // Travel is "front/rear": the fork takes the front.
    expect(geometry.fork).toEqual({ ...GENERIC_TRAIL.fork, travel: 160, axleToCrown: 569 })
    expect(geometry.wheels.front).toEqual({ rim: '29', tyreWidth: 61 })
    expect(geometry.wheels.rear).toEqual({ rim: '29', tyreWidth: 61 })
    expect(geometry.drivetrain).toBe(DEFAULT_DRIVETRAIN)
  })

  it('sets 27.5" rims from a 27.5" column', () => {
    const table = parsed()
    const { geometry, size } = applyGeometryTable(GEOMETRY, table, 3)
    expect(size).toBe('M')
    expect(geometry.wheels.front.rim).toBe('27.5')
    expect(geometry.wheels.rear.rim).toBe('27.5')
    expect(geometry.frame.reach).toBe(430)
  })

  it('sets mixed rims from a front/rear wheel size, and skips cells that aren’t numbers', () => {
    const table = parseGeometryTable(
      '\tS\tM\nWheel Size\t29/27.5\t29"/27.5"\nReach\t?\t455\nStack\t-\t630',
    )!
    const { geometry } = applyGeometryTable(GEOMETRY, table, 0)
    expect(geometry.wheels.front.rim).toBe('29')
    expect(geometry.wheels.rear.rim).toBe('27.5')
    expect(geometry.frame.reach).toBe(470)
    expect(geometry.frame.stack).toBe(625)
  })

  it('uses edited cells, and reads a blank edit as empty', () => {
    const table = parsed()
    const reach = table.rows.findIndex((r) => r.field === 'reach')
    const stack = table.rows.findIndex((r) => r.field === 'stack')
    const edited = editCell(editCell(table, reach, 2, ' 440 '), stack, 2, '')
    expect(edited.rows[reach]!.cells[2]).toBe('440')
    expect(edited.rows[stack]!.cells[2]).toBeNull()
    expect(table.rows[reach]!.cells[2]).toBe('434')
    const { geometry } = applyGeometryTable(GEOMETRY, edited, 2)
    expect(geometry.frame.reach).toBe(440)
    expect(geometry.frame.stack).toBe(GEOMETRY.frame.stack)
  })

  it('sets the photographed bike from a separate photo column', () => {
    const table = parsed()
    const column = (label: string) =>
      table.columns.findIndex((_, i) => columnLabel(table, i) === label)
    const applied = applyGeometryTable(GEOMETRY, table, column('M · 29"'), column('L · 27.5"'))
    expect(applied.geometry.frame.reach).toBe(434)
    expect(applied.size).toBe('M')
    // The traced bike with the photo column's values: frame, fork and wheels only.
    const { frame, fork, wheels } = applyGeometryTable(
      applied.geometry,
      table,
      column('L · 27.5"'),
    ).geometry
    expect(applied.photographed).toEqual({ size: 'L', frame, fork, wheels })
    expect(applied.photographed?.frame.reach).toBe(452)
    expect(applied.photographed?.wheels.rear.rim).toBe('27.5')
  })

  it('leaves the photographed bike unset with the same or no photo column', () => {
    const table = parsed()
    expect(applyGeometryTable(GEOMETRY, table, 2).photographed).toBeNull()
    expect(applyGeometryTable(GEOMETRY, table, 2, null).photographed).toBeNull()
    expect(applyGeometryTable(GEOMETRY, table, 2, 2).photographed).toBeNull()
  })
})
