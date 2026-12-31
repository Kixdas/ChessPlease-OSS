"""Expected, user-facing analysis errors."""


class ChessPleaseError(Exception):
    """Base class for errors that should be shown without a traceback."""


class PGNError(ChessPleaseError):
    """The supplied PGN is empty or contains malformed/illegal game data."""


class EngineNotFoundError(ChessPleaseError):
    """No usable UCI chess engine executable could be located."""


class EngineConfigurationError(ChessPleaseError):
    """The engine does not support a requested UCI option."""


class AnalysisError(ChessPleaseError):
    """The engine returned an incomplete or unusable analysis."""
