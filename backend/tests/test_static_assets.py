import gzip

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.static_assets import ArenaStaticFiles


def test_precompressed_variant(tmp_path):
    path = tmp_path / "assets" / "worker.mjs"
    path.parent.mkdir()
    payload = b"export const ready = true;" + b" " * 2048
    path.write_bytes(payload)
    encoded = gzip.compress(payload)
    path.with_suffix(".mjs.gz").write_bytes(encoded)
    # StaticFiles handles HTTP only. Let the parent app handle ASGI lifespan.
    app = FastAPI()
    app.mount("/", ArenaStaticFiles(directory=tmp_path))
    with TestClient(app) as client:
        result = client.get("/assets/worker.mjs", headers={"Accept-Encoding": "gzip"})
        assert result.content == payload
        assert result.headers["content-encoding"] == "gzip"
        assert int(result.headers["content-length"]) == len(encoded)
        assert "javascript" in result.headers["content-type"]
        assert "Accept-Encoding" in result.headers["vary"]
        plain = client.get("/assets/worker.mjs", headers={"Accept-Encoding": "gzip;q=0"})
        assert plain.content == payload
        assert "content-encoding" not in plain.headers
        assert result.headers["etag"] != plain.headers["etag"]
        partial = client.get("/assets/worker.mjs", headers={"Range": "bytes=0-5"})
        assert partial.status_code == 206
        assert partial.content == b"export"
