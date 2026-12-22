export const PREFIXES = ['', 'nano', 'micro', 'milli', 'centi', 'deci', 'kilo', 'mega', 'giga', 'tera'];
export const UNITS = [
  'metre', 'gram', 'second', 'ampere', 'kelvin', 'mole', 'candela', 'hertz', 'newton', 'pascal', 'joule', 'watt',
  'coulomb', 'volt', 'ohm', 'farad', 'tesla', 'litre', 'minute', 'hour', 'degreeCelsius', 'electronvolt', 'percent',
];

export interface UnitPart { prefix: string; unit: string; power: number }

/** siunitx unit commands; negative powers become \per. */
export const unitCommands = (parts: readonly UnitPart[]): string => parts.map(({ prefix, unit, power }) => {
  const size = Math.abs(power);
  const raised = size === 2 ? '\\squared' : size === 3 ? '\\cubed' : size > 3 ? `\\tothe{${size}}` : '';
  return `${power < 0 ? '\\per' : ''}${prefix ? `\\${prefix}` : ''}\\${unit}${raised}`;
}).join('');

export const NUMBER = /^[+-]?\d+([.,]\d+)?([eE][+-]?\d+)?$/;

/** `\qty{value}{unit}`, or `\unit{unit}` without a value. */
export const quantity = (value: string, unit: string): string => (value ? `\\qty{${value}}{${unit}}` : `\\unit{${unit}}`);
