"""Privacy policy for application API responses, including errors and redirects."""
from fastapi import FastAPI
from starlette.datastructures import MutableHeaders
from starlette.types import Message, Receive, Scope, Send


class CaucasHubAPI(FastAPI):
    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await super().__call__(scope, receive, send)

        path = scope["path"]
        root = (self.root_path or scope.get("root_path", "")).rstrip("/")
        if root and path.startswith(root + "/"):
            path = path[len(root):]
        if path != "/api" and not path.startswith("/api/"):
            return await super().__call__(scope, receive, send)

        # Wrap the outer send so even Starlette's unhandled 500s are covered.
        # Do not consume response bodies (PDFs and streamed downloads).
        async def private_send(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Cache-Control"] = "private, no-store"
                headers["CDN-Cache-Control"] = "no-store"
                headers["Surrogate-Control"] = "no-store"
                headers["Pragma"] = "no-cache"
                headers["Expires"] = "0"
                headers["X-Robots-Tag"] = "noindex, nofollow, nosnippet"
                vary = [key.strip() for line in headers.getlist("Vary") for key in line.split(",") if key.strip()]
                if "*" not in vary:
                    current = {key.lower() for key in vary}
                    vary.extend(key for key in ("Authorization", "Cookie") if key.lower() not in current)
                    headers["Vary"] = ", ".join(vary)
                for key in ("ETag", "Last-Modified", "Age"):
                    if key in headers:
                        del headers[key]
            await send(message)

        await super().__call__(scope, receive, private_send)
