from html.parser import HTMLParser

from chessplease.api import review


class EngineSettingsParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.selected_values = {}
        self.current_setting = None

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "select" and attrs.get("form") == "analysis-form":
            self.current_setting = attrs["name"]
        if tag == "option" and self.current_setting and "selected" in attrs:
            self.selected_values[self.current_setting] = int(attrs["value"]) if "value" in attrs else None

    def handle_endtag(self, tag):
        if tag == "select":
            self.current_setting = None


def test_engine_settings_are_dropdowns_bound_to_the_analysis_form():
    parser = EngineSettingsParser()
    parser.feed(review().body.decode("utf-8"))

    assert parser.selected_values == {"multipv": 3, "depth": 14, "threads": 1, "hash_mb": 128}
