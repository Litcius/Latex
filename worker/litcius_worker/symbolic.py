"""Vectorised evaluation and exact derivatives of the expression trees used as fit models."""

import math

import numpy

from .errors import WorkerError

FUNCTIONS = {"sqrt": numpy.sqrt, "exp": numpy.exp, "ln": numpy.log, "log10": numpy.log10, "abs": numpy.abs,
             "sin": numpy.sin, "cos": numpy.cos, "tan": numpy.tan, "asin": numpy.arcsin,
             "acos": numpy.arccos, "atan": numpy.arctan}


def check_model(node):
    """A model must be a smooth arithmetic formula."""
    kind = node[0]
    if kind == "constant" and isinstance(node[1], float):
        return
    if kind == "column":
        return
    if kind == "unary" and node[1] in ("-", "+"):
        return check_model(node[2])
    if kind == "binary" and node[1] in ("+", "-", "*", "/", "**"):
        check_model(node[2])
        return check_model(node[3])
    if kind == "call" and node[1] in FUNCTIONS and len(node[2]) == 1:
        return check_model(node[2][0])
    raise WorkerError("fit.unsupported_model", "A model uses numbers, names, + - * / ** and "
                      f"{', '.join(sorted(FUNCTIONS))} only.")


def evaluate(node, names):
    """names: {identifier: float or array}. Domain problems give non-finite numbers."""
    kind = node[0]
    if kind == "constant":
        return node[1]
    if kind == "column":
        return names[node[1]]
    if kind == "unary":
        value = evaluate(node[2], names)
        return -value if node[1] == "-" else value
    if kind == "call":
        return FUNCTIONS[node[1]](evaluate(node[2][0], names))
    op, a, b = node[1], evaluate(node[2], names), evaluate(node[3], names)
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if op == "/":
        return numpy.divide(a, b)
    return numpy.power(a, b)


def _number(value):
    return ("constant", float(value))


ZERO, ONE = _number(0), _number(1)


def _op(op, a, b):
    if op in ("+", "-") and b == ZERO:
        return a
    if op == "+" and a == ZERO:
        return b
    if op == "*":
        if ZERO in (a, b):
            return ZERO
        if a == ONE:
            return b
        if b == ONE:
            return a
    if op == "/" and a == ZERO:
        return ZERO
    return ("binary", op, a, b)


def _call(name, argument):
    return ("call", name, [argument])


def derivative(node, name):
    kind = node[0]
    if kind == "constant":
        return ZERO
    if kind == "column":
        return ONE if node[1] == name else ZERO
    if kind == "unary":
        inner = derivative(node[2], name)
        return _op("-", ZERO, inner) if node[1] == "-" and inner != ZERO else inner
    if kind == "call":
        u = node[2][0]
        du = derivative(u, name)
        if du == ZERO:
            return ZERO
        function = node[1]
        square = _op("*", u, u)
        if function == "exp":
            outer = node
        elif function == "ln":
            outer = _op("/", ONE, u)
        elif function == "log10":
            outer = _op("/", ONE, _op("*", u, _number(math.log(10))))
        elif function == "sqrt":
            outer = _op("/", _number(0.5), node)
        elif function == "abs":
            outer = _op("/", u, node)
        elif function == "sin":
            outer = _call("cos", u)
        elif function == "cos":
            outer = _op("-", ZERO, _call("sin", u))
        elif function == "tan":
            outer = _op("/", ONE, _op("*", _call("cos", u), _call("cos", u)))
        elif function == "atan":
            outer = _op("/", ONE, _op("+", ONE, square))
        else:
            outer = _op("/", ONE if function == "asin" else _number(-1), _call("sqrt", _op("-", ONE, square)))
        return _op("*", outer, du)
    op, a, b = node[1], node[2], node[3]
    da, db = derivative(a, name), derivative(b, name)
    if op in ("+", "-"):
        return _op(op, da, db)
    if op == "*":
        return _op("+", _op("*", da, b), _op("*", a, db))
    if op == "/":
        return _op("-", _op("/", da, b), _op("/", _op("*", a, db), _op("*", b, b)))
    power_rule = _op("*", _op("*", b, _op("**", a, _op("-", b, ONE))), da) if da != ZERO else ZERO
    log_rule = _op("*", _op("*", node, _call("ln", a)), db) if db != ZERO else ZERO
    return _op("+", power_rule, log_rule)
