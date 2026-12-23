"""Linear unit conversions: base = value * factor + offset, in exact decimal where possible."""

from decimal import Decimal

from .errors import WorkerError
from .table import DEC

_PI = Decimal("3.14159265358979323846264338327950288419716939937510")

_UNITS = {
    "length": {"m": "1", "km": "1000", "cm": "0.01", "mm": "0.001", "um": "0.000001", "µm": "0.000001",
               "nm": "0.000000001", "in": "0.0254", "ft": "0.3048"},
    "mass": {"kg": "1", "g": "0.001", "mg": "0.000001", "lb": "0.45359237"},
    "time": {"s": "1", "ms": "0.001", "us": "0.000001", "µs": "0.000001", "min": "60", "h": "3600"},
    "angle": {"rad": "1", "deg": DEC.divide(_PI, Decimal(180))},
    "speed": {"m/s": "1", "km/h": DEC.divide(Decimal(1000), Decimal(3600)), "ft/s": "0.3048",
              "kn": DEC.divide(Decimal(1852), Decimal(3600))},
    "pressure": {"Pa": "1", "kPa": "1000", "MPa": "1000000", "bar": "100000", "mbar": "100",
                 "atm": "101325", "psi": "6894.757293168361"},
    "force": {"N": "1", "kN": "1000", "lbf": "4.4482216152605"},
    "energy": {"J": "1", "kJ": "1000", "MJ": "1000000", "cal": "4.184", "kWh": "3600000"},
    "frequency": {"Hz": "1", "kHz": "1000", "MHz": "1000000"},
}
TABLE = {name: (kind, Decimal(factor), Decimal(0))
         for kind, units in _UNITS.items() for name, factor in units.items()}
TABLE.update({
    "K": ("temperature", Decimal(1), Decimal(0)),
    "degC": ("temperature", Decimal(1), Decimal("273.15")),
    "degF": ("temperature", DEC.divide(Decimal(5), Decimal(9)),
             DEC.subtract(Decimal("273.15"), DEC.divide(Decimal(160), Decimal(9)))),
})


# Symbols that mark a units row although no conversion is offered for them.
_PREFIXED = ("V", "A", "W", "\u03a9", "\u2126", "ohm", "Ohm", "C", "F", "H", "T", "S", "Wb", "Pa", "J", "N",
             "Hz", "g", "m", "s", "mol", "L", "eV")
_PREFIXES = ("", "p", "n", "u", "\u00b5", "\u03bc", "m", "c", "k", "M", "G")
SYMBOLS = frozenset(p + u for p in _PREFIXES for u in _PREFIXED) | frozenset((
    "cd", "lm", "lx", "Bq", "Gy", "Sv", "kat", "sr", "dB", "rpm", "ppm", "ppb", "\u00b0", "\u00b0C", "\u00b0F",
    "\u2103", "\u2109", "N\u00b7m", "Nm", "m/s^2", "m/s\u00b2", "m^2", "m\u00b2", "m^3", "m\u00b3",
    "kg/m^3", "kg/m\u00b3", "g/cm^3", "g/cm\u00b3", "W/m^2", "W/m\u00b2", "V/m", "A/m", "A/m^2", "A/m\u00b2",
    "J/kg", "J/K", "J/mol", "mol/L", "mol/m^3", "mol/m\u00b3", "Pa\u00b7s", "N/m", "rad/s", "1/s", "s^-1",
    "s\u207b\u00b9"))


def is_symbol(token):
    return token in SYMBOLS


def conversion(source, target):
    """Returns (scale, shift) with target = source * scale + shift."""
    for unit in (source, target):
        if unit not in TABLE:
            raise WorkerError("unit.unknown", f"Unknown unit '{unit}'.", {"unit": unit, "known": sorted(TABLE)})
    a, b = TABLE[source], TABLE[target]
    if a[0] != b[0]:
        raise WorkerError("unit.incompatible", f"'{source}' ({a[0]}) cannot be converted to '{target}' ({b[0]}).")
    return DEC.divide(a[1], b[1]), DEC.divide(DEC.subtract(a[2], b[2]), b[1])


def ratio(y_unit, x_unit, power=1):
    """Unit of a coefficient multiplying x**power to give y. None when either unit is unknown."""
    if power == 0:
        return y_unit
    if y_unit is None or x_unit is None:
        return None
    if x_unit == "1":
        return y_unit
    if power == 1 and x_unit == y_unit:
        return "1"
    simple = x_unit.isalpha()
    base = x_unit if simple else f"({x_unit})"
    denominator = f"{base}^-{power}"
    return denominator if y_unit == "1" else f"{y_unit} {denominator}"
