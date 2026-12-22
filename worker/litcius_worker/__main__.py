import json
import sys


def run():
    # Numerical libraries are imported (through server) before stdin is read: on Windows, loading
    # them while another thread blocks on a stdin pipe can hang.
    try:
        from .server import main
    except ImportError as error:
        message = {"event": "fatal", "error": {"code": "runtime.missing_dependency",
                                               "message": f"A required package cannot be loaded: {error.name}."}}
        sys.stdout.buffer.write((json.dumps(message) + "\n").encode())
        return 3
    return main()


sys.exit(run())
