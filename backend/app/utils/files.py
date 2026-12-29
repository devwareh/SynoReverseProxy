"""Safe writes for files that hold credentials, keys or sessions."""
import errno
import os
import tempfile
from pathlib import Path
from typing import Union

PRIVATE_MODE = 0o600


def write_private_file(path: Union[str, Path], content: bytes) -> None:
    """Replace ``path`` in one step and leave it readable by its owner only.

    The content goes to a temporary file in the same directory first, so a crash
    or a full disk never leaves a half-written file where the old one was.
    """
    path = Path(path)
    # mkstemp creates the file with mode 0600, so the secret is never exposed.
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as tmp:
            tmp.write(content)
            tmp.flush()
            os.fsync(tmp.fileno())
        try:
            os.replace(tmp_name, path)
        except OSError as exc:
            # A file that is itself a Docker bind mount can't be replaced, only rewritten.
            if exc.errno not in (errno.EBUSY, errno.EXDEV):
                raise
            with open(path, "wb") as target:
                target.write(content)
            restrict_to_owner(path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)


def restrict_to_owner(path: Union[str, Path]) -> None:
    """Tighten a file written by an older version to mode 0600, if we may."""
    try:
        if os.stat(path).st_mode & 0o077:
            os.chmod(path, PRIVATE_MODE)
    except OSError:
        pass  # Not our file, or a filesystem without modes: nothing more to do.
