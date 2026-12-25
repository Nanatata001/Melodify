import json
import re
from pathlib import Path

from melodify.server import create_app


def test_edge_prefixes_cover_every_api_route(tmp_path):
    source = (Path(__file__).resolve().parents[2] / 'app' / 'cloudflare-worker.mjs').read_text(encoding='utf-8')
    prefixes = re.search(r'export const API_PREFIXES = (\[[^\]]+\])', source).group(1)
    allowed = set(json.loads(prefixes.replace("'", '"')))
    app = create_app(data_dir=tmp_path)
    # API docs stay local: they are deliberately not reachable through the edge.
    paths = [path for route in app.routes if (path := getattr(route, 'path', '')).startswith('/api/')
             and not path.startswith(('/api/docs', '/api/openapi.json'))]
    assert paths
    assert not {'docs', 'openapi.json'} & allowed
    assert {path.split('/')[2] for path in paths} <= allowed
    assert {'private-projects', 'shared-links'} <= allowed
