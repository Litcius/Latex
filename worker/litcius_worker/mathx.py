"""Functions whose results do not depend on the platform's C library, where Python allows it."""

import decimal
import math

_D = decimal.Context(prec=40, Emax=9999, Emin=-9999,
                     traps=[decimal.InvalidOperation, decimal.DivisionByZero, decimal.Overflow])


class MathError(ValueError):
    pass


def _finite(value):
    result = float(value)
    if math.isnan(result):
        raise MathError("domain error")
    if math.isinf(result):
        raise MathError("overflow")
    if result == 0 and value != 0:
        raise MathError("underflow")
    return result


def _call(operation, *args):
    if not all(math.isfinite(a) for a in args):
        raise MathError("non-finite argument")
    try:
        return _finite(operation(*[decimal.Decimal(a) for a in args]))
    except decimal.Overflow:
        raise MathError("overflow") from None
    except decimal.DecimalException:
        raise MathError("domain error") from None


def exp(x):
    result = _call(_D.exp, x)
    if result == 0:
        raise MathError("underflow")
    return result


def ln(x):
    if x <= 0:
        raise MathError("logarithm of a non-positive number")
    return _call(_D.ln, x)


def log10(x):
    if x <= 0:
        raise MathError("logarithm of a non-positive number")
    return _call(_D.log10, x)


def power(x, y):
    if x == 0:
        if y < 0:
            raise ZeroDivisionError
        return 1.0 if y == 0 else 0.0
    result = _call(_D.power, x, y)
    if result == 0:
        raise MathError("underflow")
    return result


def platform_function(function, *args):
    """libm result rounded to 15 digits; platforms may still differ in rare boundary cases."""
    try:
        return float(format(_finite(function(*args)), ".15g"))
    except OverflowError:
        raise MathError("overflow") from None
    except ValueError:
        raise MathError("domain error") from None
