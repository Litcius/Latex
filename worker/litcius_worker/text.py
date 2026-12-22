"""Labels: plain text, with $...$ for a small set of mathematics that both renderers understand."""

import re

from .errors import WorkerError

GREEK = ("alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho "
         "sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega").split()
COMMANDS = set(GREEK) | set("times cdot pm approx sim leq geq neq infty partial nabla circ prime degree "
                            "frac sqrt mathrm mathit mathbf bar hat tilde vec dot sum int ln log exp sin cos "
                            "tan left right , ;".split())
MATH_RE = re.compile(r"[A-Za-z0-9 ^_{}()\[\]+\-=*/.,;:|<>'!\\]*")


def segments(text):
    """[(is_math, content)]. A single unpaired '$' is an ordinary character."""
    parts = text.split("$")
    if len(parts) % 2 == 0:
        parts[-2:] = ["$".join(parts[-2:])]
    out = []
    for k, part in enumerate(parts):
        if k % 2:
            commands = re.findall(r"\\([A-Za-z]+|.)", part)
            if not MATH_RE.fullmatch(part) or any(c not in COMMANDS for c in commands):
                raise WorkerError("plot.math", "Unsupported mathematics in a label.",
                                  {"text": part[:100], "commands": sorted(COMMANDS)})
        if part:
            out.append((bool(k % 2), part))
    return out


def for_matplotlib(text):
    return "".join(f"${part}$" if math else part.replace("$", r"\$") for math, part in segments(text))


_TEX = {"\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "$": r"\$", "&": r"\&", "#": r"\#", "_": r"\_",
        "%": r"\%", "^": r"\textasciicircum{}", "~": r"\textasciitilde{}", "<": r"\textless{}",
        ">": r"\textgreater{}", "|": r"\textbar{}", '"': r"\textquotedblright{}", "°": r"\textdegree{}",
        "µ": r"\ensuremath{\mu}", "μ": r"\ensuremath{\mu}", "Ω": r"\ensuremath{\Omega}",
        "·": r"\textperiodcentered{}", "×": r"\texttimes{}", "±": r"\textpm{}", "−": r"\textminus{}",
        "²": r"\textsuperscript{2}", "³": r"\textsuperscript{3}"}


def for_tex(text):
    out = []
    for math, part in segments(text):
        if math:
            out.append(rf"\ensuremath{{{part}}}")
        else:
            out.append("".join(_TEX.get(c, " " if ord(c) < 32 else c) for c in part).replace("--", "-{}-"))
    return "".join(out)
