"""Functions whose results do not depend on the platform's C library, where Python allows it."""

import decimal
import math

_D = decimal.Context(prec=40, Emax=9999, Emin=-9999,
                     traps=[decimal.InvalidOperation, decimal.DivisionByZero, decimal.Overflow])


class MathError(ValueError):
    pass


def _finite(value):
    result = float(value)
    if math.isinf(result) or math.isnan(result):
        raise MathError("overflow")
    return result


def _call(operation, *args):
    if not all(math.isfinite(a) for a in args):
        raise MathError("non-finite argument")
    try:
        return _finite(operation(*[decimal.Decimal(a) for a in args]))
    except decimal.DecimalException:
        raise MathError("domain or overflow") from None


def exp(x):
    return _call(_D.exp, x)


def ln(x):
    if x <= 0:
        raise MathError("logarithm of a non-positive number")
    return _call(_D.ln, x)


def log10(x):
    if x <= 0:
        raise MathError("logarithm of a non-positive number")
    return _call(_D.log10, x)


def power(x, y):
    if x == 0 and y == 0:
        return 1.0
    return _call(_D.power, x, y)


def platform_function(function, *args):
    """libm result rounded to 15 digits; platforms may still differ in rare boundary cases."""
    try:
        return float(format(_finite(function(*args)), ".15g"))
    except (ValueError, OverflowError):
        raise MathError("domain or overflow") from None
