"""Admin API client, standard library only. Passwords are never CLI arguments."""

import argparse
import getpass
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.getenv("XIPO_URL", "http://localhost:8080"))
    parser.add_argument("--username", default=os.getenv("ADMIN_USERNAME", "admin"))
    commands = parser.add_subparsers(dest="cmd", required=True)
    site = commands.add_parser("settings")
    site.add_argument("--invite-required", action=argparse.BooleanOptionalAction)
    site.add_argument("--captcha-enabled", action=argparse.BooleanOptionalAction)
    site.add_argument("--max-pages-per-task", type=int)
    commands.add_parser("providers")
    commands.add_parser("probe").add_argument("id", type=int)
    for action in [
        "users",
        "invites",
        "books",
        "tasks",
        "disable",
        "enable",
        "password",
        "delete-user",
        "invite",
        "revoke",
        "book",
        "edit-book",
        "delete-book",
        "cancel",
    ]:
        sub = commands.add_parser(action)
        if action in ("users", "invites", "books", "tasks"):
            sub.add_argument("--offset", type=int, default=0)
            sub.add_argument("--limit", type=int, default=50)
        elif action == "invite":
            sub.add_argument("--uses", type=int, default=1)
            sub.add_argument("--days", type=int, default=0)
            sub.add_argument("--note", default="")
        else:
            sub.add_argument("id", type=str if action == "cancel" else int)
        if action == "edit-book":
            sub.add_argument("--title")
            sub.add_argument("--subject")
            sub.add_argument("--school")
            sub.add_argument("--description")
            sub.add_argument("--kind", choices=["真题", "模拟题", "练习题"])
            sub.add_argument("--visibility", choices=["private", "group", "shared"])
        if action.startswith("delete-"):
            sub.add_argument("--yes", action="store_true", required=True)
    args = parser.parse_args()
    base = args.url.rstrip("/") + "/api/admin/"
    token = ""

    def call(method, path, body=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        req = Request(
            base + path,
            data=json.dumps(body).encode() if body is not None else None,
            method=method,
            headers=headers,
        )
        with urlopen(req, timeout=30) as response:
            return json.load(response)

    token = call(
        "POST",
        "login",
        dict(
            username=args.username,
            password=os.getenv("ADMIN_PASSWORD") or getpass.getpass("管理员密码 "),
        ),
    )["token"]
    name = args.cmd
    uid = quote(str(getattr(args, "id", "")), safe="")
    if name in ("users", "invites", "books", "tasks"):
        path = "upload/tasks" if name == "tasks" else name
        out = call("GET", path + f"?limit={args.limit}&offset={args.offset}")
    elif name == "settings":
        changes = {
            k: getattr(args, k)
            for k in ("invite_required", "captcha_enabled", "max_pages_per_task")
            if getattr(args, k) is not None
        }
        out = call("PATCH", "settings", changes) if changes else call("GET", "settings")
    elif name == "providers":
        out = call("GET", "providers")
    elif name == "probe":
        out = call("POST", "providers/probe", {"provider_id": args.id})
    elif name in ("disable", "enable"):
        out = call("PATCH", "users/" + uid, dict(disabled=name == "disable"))
    elif name == "password":
        out = call(
            "PUT",
            "users/" + uid + "/password",
            dict(password=getpass.getpass("用户新密码 ")),
        )
    elif name == "delete-user":
        out = call("DELETE", "users/" + uid)
    elif name == "invite":
        out = call(
            "POST", "invites", dict(max_uses=args.uses, days=args.days, note=args.note)
        )
    elif name == "revoke":
        out = call("POST", "invites/" + uid + "/revoke")
    elif name == "cancel":
        out = call("POST", "upload/tasks/" + uid + "/cancel")
    elif name == "book":
        out = call("GET", "books/" + uid)
    elif name == "delete-book":
        out = call("DELETE", "books/" + uid)
    elif name == "edit-book":
        out = call(
            "PATCH",
            "books/" + uid,
            {
                k: getattr(args, k)
                for k in [
                    "title",
                    "subject",
                    "school",
                    "kind",
                    "description",
                    "visibility",
                ]
                if getattr(args, k) != None
            },
        )
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except HTTPError as exc:
        sys.exit(f"管理接口返回 HTTP {exc.code}")
    except (URLError, TimeoutError):
        sys.exit("连接管理接口失败")
