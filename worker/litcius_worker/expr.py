"""A small expression language for derived columns and filters. Nothing is ever executed."""

import math
import re

from . import mathx
from .errors import WorkerError

MAX_LENGTH = 2_000
MAX_NODES = 200
MAX_DEPTH = 32
MAX_EVALUATIONS = 50_000_000

TOKEN = re.compile(r"""\s*(?:
    (?P<number>(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]{1,4})?)
  | (?P<name>[^\W\d]\w*)
  | (?P<quoted>`[^`]*`)
  | (?P<string>"[^"\\]*"|'[^'\\]*')
  | (?P<op>\*\*|==|!=|<=|>=|[-+*/%<>(),])
)""", re.VERBOSE)

# name -> (minimum arguments, maximum arguments, function on floats)
FUNCTIONS = {
    "abs": (1, 1, abs), "sqrt": (1, 1, math.sqrt), "exp": (1, 1, mathx.exp),
    "ln": (1, 1, mathx.ln), "log10": (1, 1, mathx.log10), "floor": (1, 1, math.floor),
    "ceil": (1, 1, math.ceil), "min": (2, 16, min), "max": (2, 16, max),
    "round": (1, 2, None), "radians": (1, 1, None), "degrees": (1, 1, None),
    "ismissing": (1, 1, None), "where": (3, 3, None),
}
PLATFORM = {"sin": (1, math.sin), "cos": (1, math.cos), "tan": (1, math.tan), "asin": (1, math.asin),
            "acos": (1, math.acos), "atan": (1, math.atan), "atan2": (2, math.atan2)}
CONSTANTS = {"pi": math.pi, "e": math.e, "true": True, "false": False}
BINARY = {"or": 1, "and": 2, "==": 4, "!=": 4, "<": 4, "<=": 4, ">": 4, ">=": 4,
          "+": 5, "-": 5, "*": 6, "/": 6, "%": 6, "**": 8}


def fail(message, position=None):
    details = None if position is None else {"position": position}
    raise WorkerError("expression.invalid", message, details)


def tokenize(text):
    if not isinstance(text, str) or not text.strip():
        fail("The expression is empty.")
    if len(text) > MAX_LENGTH:
        fail("The expression is too long.")
    tokens, position = [], 0
    text = text.rstrip()
    while position < len(text):
        match = TOKEN.match(text, position)
        if not match:
            fail(f"Unexpected character {text[position:].lstrip()[:1]!r}.", position)
        kind = match.lastgroup
        value = match.group(kind)
        if kind == "name" and value in ("and", "or", "not"):
            kind = "op"
        tokens.append((kind, value, match.start(kind)))
        position = match.end()
    tokens.append(("end", "", len(text)))
    return tokens


class Expression:
    def __init__(self, text):
        self.tokens = tokenize(text)
        self.position = 0
        self.nodes = 0
        self.columns = []
        self.platform_sensitive = False
        self.tree = self.parse(0, 0)
        if self.tokens[self.position][0] != "end":
            fail("Unexpected text after the expression.", self.tokens[self.position][2])

    def take(self, expected=None):
        token = self.tokens[self.position]
        if expected is not None and token[1] != expected:
            fail(f"Expected '{expected}'.", token[2])
        self.position += 1
        return token

    def node(self, *parts):
        self.nodes += 1
        if self.nodes > MAX_NODES:
            fail("The expression is too complex.")
        return parts

    def parse(self, minimum, depth):
        if depth > MAX_DEPTH:
            fail("The expression is nested too deeply.")
        left = self.prefix(depth + 1)
        chain = 0
        while True:
            kind, value, position = self.tokens[self.position]
            precedence = BINARY.get(value) if kind == "op" else None
            if precedence is None or precedence < minimum:
                return left
            chain += 1
            if chain > MAX_DEPTH:
                fail("Too many operators in a row; use parentheses to group them.", position)
            self.take()
            # ** is right associative, the others left.
            right = self.parse(precedence if value == "**" else precedence + 1, depth + 1)
            if precedence == 4 and self.tokens[self.position][1] in ("==", "!=", "<", "<=", ">", ">="):
                fail("Chain comparisons with 'and'.", position)
            left = self.node("binary", value, left, right)

    def prefix(self, depth):
        kind, value, position = self.take()
        if kind == "number":
            number = float(value)
            if math.isinf(number) or (number == 0 and value.lower().partition("e")[0].strip("0.")):
                fail("Number out of range.", position)
            return self.node("constant", number)
        if kind == "string":
            return self.node("constant", value[1:-1])
        if kind == "quoted":
            return self.column(value[1:-1])
        if kind == "name":
            if self.tokens[self.position][1] == "(":
                return self.call(value, position, depth)
            if value in CONSTANTS:
                return self.node("constant", CONSTANTS[value])
            return self.column(value)
        if value == "(":
            inner = self.parse(0, depth + 1)
            self.take(")")
            return inner
        if value in ("-", "+"):
            return self.node("unary", value, self.parse(7, depth + 1))
        if value == "not":
            return self.node("unary", value, self.parse(3, depth + 1))
        fail("A value was expected.", position)

    def column(self, name):
        if name not in self.columns:
            self.columns.append(name)
        return self.node("column", name)

    def call(self, name, position, depth):
        if name in PLATFORM:
            low = high = PLATFORM[name][0]
            self.platform_sensitive = True
        elif name in FUNCTIONS:
            low, high = FUNCTIONS[name][:2]
        else:
            fail(f"Unknown function '{name}'.", position)
        self.take("(")
        args = []
        if self.tokens[self.position][1] != ")":
            args.append(self.parse(0, depth + 1))
            while self.tokens[self.position][1] == ",":
                self.take()
                args.append(self.parse(0, depth + 1))
        self.take(")")
        if not low <= len(args) <= high:
            fail(f"Wrong number of arguments for '{name}'.", position)
        return self.node("call", name, args)

    def evaluate(self, table, ctx):
        """Returns (values, row errors as {message: [row indices]}). None means missing."""
        columns = {name: table.column(name) for name in self.columns}
        if self.nodes * table.rows > MAX_EVALUATIONS:
            raise WorkerError("limit.expression", "The expression is too costly for this table.")
        errors, out = {}, []
        for i in range(table.rows):
            ctx.tick("evaluate", i, table.rows)
            try:
                value = _evaluate(self.tree, columns, i)
                if isinstance(value, float) and math.isnan(value):
                    raise mathx.MathError("result is not a number")
            except (mathx.MathError, ZeroDivisionError, OverflowError, ValueError) as error:
                message = str(error)
                if isinstance(error, ZeroDivisionError):
                    message = "division by zero"
                elif message == "math domain error":
                    message = "domain error"
                errors.setdefault(message, []).append(i)
                value = None
            out.append(value)
        return out, errors


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise WorkerError("expression.type", "A number was expected in the expression.")
    return float(value)


def _boolean(value):
    if not isinstance(value, bool):
        raise WorkerError("expression.type", "A true/false value was expected in the expression.")
    return value


def _finite(value):
    if math.isinf(value):
        raise OverflowError("overflow")
    return value


def _evaluate(node, columns, i):
    kind = node[0]
    if kind == "constant":
        return node[1]
    if kind == "column":
        return columns[node[1]].values[i]
    if kind == "unary":
        value = _evaluate(node[2], columns, i)
        if value is None:
            return None
        if node[1] == "not":
            return not _boolean(value)
        return -_number(value) if node[1] == "-" else _number(value)
    if kind == "binary":
        return _binary(node[1], _evaluate(node[2], columns, i), _evaluate(node[3], columns, i))
    name, args = node[1], node[2]
    if name == "where":
        condition = _evaluate(args[0], columns, i)
        if condition is None:
            return None
        return _evaluate(args[1 if _boolean(condition) else 2], columns, i)
    values = [_evaluate(a, columns, i) for a in args]
    if name == "ismissing":
        return values[0] is None
    if any(v is None for v in values):
        return None
    numbers = [_number(v) for v in values]
    if name in PLATFORM:
        return mathx.platform_function(PLATFORM[name][1], *numbers)
    if name == "radians":
        return _finite(numbers[0] * (math.pi / 180.0))
    if name == "degrees":
        return _finite(numbers[0] * (180.0 / math.pi))
    if name == "round":
        digits = numbers[1] if len(numbers) > 1 else 0.0
        if digits != int(digits) or not -300 <= digits <= 300:
            raise ValueError("invalid number of digits")
        return round(numbers[0], int(digits))
    if name in ("floor", "ceil"):
        return float(FUNCTIONS[name][2](numbers[0]))
    return float(FUNCTIONS[name][2](*numbers))


def _binary(op, a, b):
    if op in ("and", "or"):
        for value in (a, b):
            if value is not None:
                _boolean(value)
        decisive = op == "or"
        if a is decisive or b is decisive:
            return decisive
        return None if a is None or b is None else not decisive
    if a is None or b is None:
        return None
    if op in ("==", "!=", "<", "<=", ">", ">="):
        numeric = [isinstance(v, (int, float)) and not isinstance(v, bool) for v in (a, b)]
        if not all(numeric) and type(a) is not type(b):
            raise WorkerError("expression.type", "Values of different types cannot be compared.")
        return {"==": a == b, "!=": a != b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b}[op]
    x, y = _number(a), _number(b)
    if op == "+":
        return _finite(x + y)
    if op == "-":
        return _finite(x - y)
    if op in ("*", "/"):
        result = _finite(x * y if op == "*" else x / y)
        if result == 0 and x != 0 and (op == "/" and not math.isinf(y) or op == "*" and y != 0):
            raise mathx.MathError("underflow")
        return result
    if op == "%":
        return x % y
    return mathx.power(x, y)
