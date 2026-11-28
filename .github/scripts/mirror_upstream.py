#!/usr/bin/env python3
"""Mirror deepseek-ai/deepseek-harness into this repository.

What it does
------------
1. Detect: compares upstream branches / tags / releases with the fork.
2. Branches: every upstream branch is mirrored to the fork. Branches that only
   exist in the fork are never touched and never deleted. A branch listed in
   PROTECTED_BRANCHES is never touched even if upstream later adds the same name.
   Before a forced overwrite the previous head is saved to
   refs/heads/<BACKUP_PREFIX>/<branch> so nothing is lost.
3. Tags: every missing upstream tag is created as-is (same object, same target
   commit). Fork-only tags and tags matching PROTECTED_TAG_PATTERNS are never
   deleted or overwritten.
4. Releases: every missing upstream release is recreated with the original
   title / body / prerelease flag. GitHub does not allow back-dating
   `published_at` (verified: both POST and PATCH silently ignore it), so the
   original publish time is kept as a visible footer line while the original
   body itself stays byte-identical.
5. Assets: release assets are downloaded and re-uploaded.

Only the Python 3 standard library is used.

Refs are moved through the Git Data API instead of `git push`: GITHUB_TOKEN is
not allowed to push commits that add or change files under
`.github/workflows/`, while the API can point a ref at any object that already
exists in the fork network (all upstream commits do). This also means no clone
is needed, so a run is fast and uses almost no disk.
"""

from __future__ import annotations

import fnmatch
import http.client
import json
import os
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API = "https://api.github.com"
UPLOAD_API = "https://uploads.github.com"

TOKEN = (
    os.environ.get("GH_TOKEN")
    or os.environ.get("MIRROR_TOKEN")
    or os.environ.get("GITHUB_TOKEN")
    or ""
).strip()
UPSTREAM = os.environ.get("UPSTREAM_REPO", "deepseek-ai/deepseek-harness").strip()
TARGET = (
    os.environ.get("TARGET_REPO") or os.environ.get("GITHUB_REPOSITORY", "")
).strip()


def env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() not in ("false", "0", "no", "off", "skip")


MIRROR_BRANCHES = env_bool("MIRROR_BRANCHES", True)
MIRROR_TAGS = env_bool("MIRROR_TAGS", True)
MIRROR_RELEASES = env_bool("MIRROR_RELEASES", True)
MIRROR_ASSETS = env_bool("MIRROR_ASSETS", True)
ADD_FOOTER = env_bool("MIRROR_FOOTER", True)
DRY_RUN = env_bool("DRY_RUN", False)
FORCE = env_bool("FORCE_RUN", False)
ALLOW_DIVERGED = env_bool("ALLOW_DIVERGED", True)
ADOPT_EXISTING = env_bool("ADOPT_EXISTING", False)
SKIP_DRAFTS = env_bool("SKIP_DRAFTS", True)
BACKUP_PREFIX = os.environ.get("BACKUP_PREFIX", "mirror-backup").strip("/")
MAX_ASSET_BYTES = int(os.environ.get("MAX_ASSET_BYTES", str(2 * 1024**3)))

MARKER = "<!-- mirror-upstream:%s -->" % UPSTREAM
PROTECTED_BRANCHES = {
    b.strip()
    for b in (
        os.environ.get("PROTECTED_BRANCHES")
        or "linux-custom-titlebar,linux-package-official,fix/linux-sharp-sigsegv-v2"
    ).split(",")
    if b.strip()
}
PROTECTED_TAG_PATTERNS = [
    p.strip()
    for p in (
        os.environ.get("PROTECTED_TAG_PATTERNS")
        or "linux-*,v*-linux-x64*,untagged-*"
    ).split(",")
    if p.strip()
]

ERRORS: list[str] = []
SUMMARY: list[str] = []


def log(msg: str = "") -> None:
    print(msg, flush=True)


def err(msg: str) -> None:
    print("ERROR: " + msg, file=sys.stderr, flush=True)
    ERRORS.append(msg)


def note(msg: str) -> None:
    SUMMARY.append(msg)
    log(msg)


def is_protected_branch(name: str) -> bool:
    return name in PROTECTED_BRANCHES or name.startswith(BACKUP_PREFIX + "/")


def is_protected_tag(name: str) -> bool:
    return any(fnmatch.fnmatch(name, pattern) for pattern in PROTECTED_TAG_PATTERNS)


def q(name: str, safe: str = "") -> str:
    return urllib.parse.quote(name, safe=safe)


# ---------------------------------------------------------------- work dir ---
def work_dir() -> Path:
    """Pick a directory on the local disk. /tmp is explicitly avoided."""
    candidates = [
        os.environ.get("MIRROR_WORKDIR"),
        os.path.join(os.environ["RUNNER_WORKSPACE"], "mirror-work")
        if os.environ.get("RUNNER_WORKSPACE")
        else None,
        os.path.join(os.path.expanduser("~"), "mirror-work"),
    ]
    for cand in candidates:
        if not cand:
            continue
        path = Path(cand).expanduser().resolve()
        if str(path) == "/tmp" or str(path).startswith("/tmp/"):
            log("! skip %s : /tmp is never used for mirror work" % path)
            continue
        path.mkdir(parents=True, exist_ok=True)
        return path
    raise SystemExit("no usable work directory on the local disk")


# ------------------------------------------------------------------ github ---
def api(method: str, path: str, data=None, accept: str = "application/vnd.github+json"):
    url = path if path.startswith("http") else API + path
    body = None
    headers = {
        "Authorization": "Bearer " + TOKEN,
        "Accept": accept,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "dsh-upstream-mirror",
    }
    if data is not None:
        body = json.dumps(data).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                raw = resp.read()
                return json.loads(raw.decode("utf-8")) if raw else None
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:400]
            if exc.code in (403, 429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise RuntimeError("%s %s -> HTTP %s %s" % (method, url, exc.code, detail))
        except (urllib.error.URLError, http.client.HTTPException):
            if attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise
    return None


def api_paged(path: str):
    out, page = [], 1
    sep = "&" if "?" in path else "?"
    while True:
        chunk = api("GET", "%s%sper_page=100&page=%d" % (path, sep, page)) or []
        if not isinstance(chunk, list) or not chunk:
            break
        out.extend(chunk)
        if len(chunk) < 100:
            break
        page += 1
    return out


def collect(repo: str):
    """Return (branches, tags, releases) as name -> peeled commit / release obj.

    Tags are compared by the commit they resolve to (the /tags endpoint peels
    annotated tags). The exact tag object is only fetched when a tag actually
    has to be created or moved, so a fork tag that already points at the same
    commit is left alone.
    """
    branches = {b["name"]: b["commit"]["sha"] for b in api_paged("/repos/%s/branches" % repo)}
    tags = {t["name"]: t["commit"]["sha"] for t in api_paged("/repos/%s/tags" % repo)}
    releases = {r["tag_name"]: r for r in api_paged("/repos/%s/releases" % repo)}
    return branches, tags, releases


def upstream_tag_object(name: str) -> str:
    """Exact ref object of an upstream tag (tag object when annotated)."""
    data = api("GET", "/repos/%s/git/ref/tags/%s" % (UPSTREAM, q(name, safe="/")))
    return (data or {}).get("object", {}).get("sha") or ""


# -------------------------------------------------------------------- refs ---
def get_ref_sha(name: str, kind: str = "heads") -> str | None:
    try:
        data = api(
            "GET",
            "/repos/%s/git/ref/%s/%s" % (TARGET, kind, q(name, safe="/")),
        )
    except RuntimeError as exc:
        if "HTTP 404" in str(exc):
            return None
        raise
    return (data or {}).get("object", {}).get("sha")


def create_ref(name: str, sha: str, kind: str = "heads") -> None:
    api(
        "POST",
        "/repos/%s/git/refs" % TARGET,
        {"ref": "refs/%s/%s" % (kind, name), "sha": sha},
    )


def update_ref(name: str, sha: str, kind: str = "heads") -> None:
    api(
        "PATCH",
        "/repos/%s/git/refs/%s/%s" % (TARGET, kind, q(name, safe="/")),
        {"sha": sha, "force": True},
    )


def _upsert_ref(name: str, sha: str, kind: str = "heads") -> None:
    """Create/update a ref on the target repo through the API."""
    if get_ref_sha(name, kind) is None:
        create_ref(name, sha, kind)
    else:
        update_ref(name, sha, kind)


# ---------------------------------------------------------------- branches ---
def compare_status(branch: str) -> str:
    """Return diverged / ahead / behind / identical for upstream...fork."""
    owner = TARGET.split("/")[0]
    upstream_owner = UPSTREAM.split("/")[0]
    base = "%s:%s" % (upstream_owner, q(branch))
    head = "%s:%s" % (owner, q(branch))
    try:
        data = api("GET", "/repos/%s/compare/%s...%s" % (TARGET, base, head))
        return (data or {}).get("status", "unknown")
    except RuntimeError as exc:
        log("  ! compare %s failed: %s" % (branch, exc))
        return "unknown"


def mirror_branches(up: dict, local: dict) -> None:
    if not MIRROR_BRANCHES:
        note("- 分支: 已按配置跳过")
        return

    pending = []
    for name, sha in sorted(up.items()):
        if is_protected_branch(name):
            note("- 分支 `%s`: 在保护名单中，保持不动" % name)
            continue
        if local.get(name) != sha:
            pending.append(name)

    if not pending:
        note("- 分支: 全部已与上游一致")
        return

    for name in pending:
        old = local.get(name)
        new = up[name]
        if not old:
            if DRY_RUN:
                note("- 分支 `%s`: 新建 -> `%s` (dry-run)" % (name, new[:12]))
                continue
            try:
                create_ref(name, new)
                note("- 分支 `%s`: 新建 -> `%s`" % (name, new[:12]))
            except RuntimeError as exc:
                err("新建分支 %s 失败：%s" % (name, exc))
            continue

        status = compare_status(name)
        if status in ("diverged", "ahead", "unknown"):
            if not ALLOW_DIVERGED:
                note(
                    "- 分支 `%s`: 与上游分叉（%s），已跳过（allow_diverged=false）"
                    % (name, status)
                )
                continue
            backup = "%s/%s" % (BACKUP_PREFIX, name)
            if DRY_RUN:
                note("- 备份分支 `%s` -> `%s` (dry-run)" % (backup, old[:12]))
            else:
                try:
                    _upsert_ref(backup, old)
                    note("- 备份分支 `%s` -> `%s`（覆盖前的旧 head）" % (backup, old[:12]))
                except RuntimeError as exc:
                    err("备份分支 %s 失败，已跳过覆盖：%s" % (backup, exc))
                    continue

        if DRY_RUN:
            note("- 分支 `%s`: `%s` -> `%s` (dry-run)" % (name, old[:12], new[:12]))
            continue
        try:
            current = get_ref_sha(name)
            if current != old:
                err(
                    "分支 %s 在检测后被改动（%s != %s），本次跳过"
                    % (name, current, old)
                )
                continue
            update_ref(name, new)
            note("- 分支 `%s`: `%s` -> `%s`" % (name, old[:12], new[:12]))
        except RuntimeError as exc:
            err("更新分支 %s 失败：%s" % (name, exc))


# -------------------------------------------------------------------- tags ---
def mirror_tags(up: dict, local: dict) -> None:
    if not MIRROR_TAGS:
        note("- 标签: 已按配置跳过")
        return

    missing, moved = [], []
    for name, sha in sorted(up.items()):
        if is_protected_tag(name):
            note("- 标签 `%s`: 在保护名单中，保持不动" % name)
            continue
        if name not in local:
            missing.append(name)
        elif local[name] != sha:
            moved.append(name)

    if not missing and not moved:
        note("- 标签: 全部已与上游一致")
        return

    for name in missing:
        if DRY_RUN:
            note("- 标签 `%s` (dry-run)" % name)
            continue
        try:
            sha = upstream_tag_object(name)
            create_ref(name, sha, "tags")
            note("- 标签 `%s` -> `%s`" % (name, sha[:12]))
        except RuntimeError as exc:
            err("新建标签 %s 失败：%s" % (name, exc))

    for name in moved:
        if DRY_RUN:
            note("- 标签 `%s` 已存在但指向不同提交 (dry-run)" % name)
            continue
        try:
            current = get_ref_sha(name, "tags")
            if current != local[name]:
                err(
                    "标签 %s 在检测后被改动（%s != %s），本次跳过"
                    % (name, current, local[name])
                )
                continue
            sha = upstream_tag_object(name)
            update_ref(name, sha, "tags")
            note("- 标签 `%s` 已对齐到 `%s`" % (name, sha[:12]))
        except RuntimeError as exc:
            err("对齐标签 %s 失败：%s" % (name, exc))


# ---------------------------------------------------------------- releases ---
def footer(tag: str, rel: dict) -> str:
    if not ADD_FOOTER:
        return ""
    published = rel.get("published_at") or rel.get("created_at") or "未知"
    url = "https://github.com/%s/releases/tag/%s" % (UPSTREAM, q(tag, safe="/"))
    return (
        "\n\n---\n\n"
        "%s\n"
        "> 镜像自 [%s](%s) · 上游发布时间：`%s`\n"
        "> GitHub API 不允许回填 Release 发布时间，故在此保留原始时间。\n"
        % (MARKER, UPSTREAM, url, published)
    )


def strip_footer(body: str) -> str:
    idx = body.rfind(MARKER)
    if idx == -1:
        return body
    return body[:idx].rstrip("\n")


def release_payload(tag: str, rel: dict) -> dict:
    return {
        "tag_name": tag,
        "name": rel.get("name") or tag,
        "body": (rel.get("body") or "") + footer(tag, rel),
        "draft": bool(rel.get("draft")),
        "prerelease": bool(rel.get("prerelease")),
        "make_latest": "false",
    }


def tag_exists(tag: str) -> bool:
    return get_ref_sha(tag, "tags") is not None


def _is_mirror_body(local_body: str, upstream_body: str) -> bool:
    return MARKER in local_body or local_body.rstrip("\n") == upstream_body.rstrip("\n")


def _release_changed(local: dict, upstream: dict, tag: str) -> bool:
    if strip_footer(local.get("body") or "") != (upstream.get("body") or "").rstrip("\n"):
        return True
    if (local.get("name") or "") != (upstream.get("name") or tag):
        return True
    if bool(local.get("prerelease")) != bool(upstream.get("prerelease")):
        return True
    return False


def mirror_releases(up: dict, local: dict, touched: set[str] | None = None) -> None:
    if not MIRROR_RELEASES:
        note("- 发布: 已按配置跳过")
        return

    touched = touched or set()
    missing, changed, adopt = [], [], []
    for tag, rel in sorted(up.items(), key=lambda kv: kv[1].get("published_at") or ""):
        if is_protected_tag(tag):
            note("- 发布 `%s`: 标签在保护名单中，保持不动" % tag)
            continue
        if SKIP_DRAFTS and rel.get("draft"):
            note("- 发布 `%s`: 上游为 draft，跳过" % tag)
            continue
        if tag not in local:
            missing.append(tag)
            continue
        lr = local[tag]
        lb = lr.get("body") or ""
        ub = (rel.get("body") or "").rstrip("\n")
        if MARKER in lb:
            if _release_changed(lr, rel, tag):
                changed.append(tag)
        elif lb.rstrip("\n") == ub:
            if ADOPT_EXISTING:
                adopt.append(tag)
        else:
            note("- 发布 `%s`: 正文与上游不同且无镜像标记，视为 fork 自定义，保持不动" % tag)

    if not missing and not changed and not adopt and not touched:
        note("- 发布: 全部已与上游一致")
        return

    for tag in missing:
        rel = up[tag]
        if DRY_RUN:
            note(
                "- 发布 `%s`（%s，预发布=%s）待创建 (dry-run)"
                % (tag, rel.get("published_at"), bool(rel.get("prerelease")))
            )
            continue
        if not tag_exists(tag):
            err("跳过发布 %s：目标仓库缺少同名标签" % tag)
            continue
        try:
            created = api("POST", "/repos/%s/releases" % TARGET, release_payload(tag, rel))
        except RuntimeError as exc:
            err("创建发布 %s 失败：%s" % (tag, exc))
            continue
        note(
            "- 发布 `%s` 已镜像（原始发布时间 %s）"
            % (tag, rel.get("published_at") or rel.get("created_at"))
        )
        if MIRROR_ASSETS and rel.get("assets"):
            mirror_assets(created, rel)

    for tag in changed + adopt:
        rel = up[tag]
        lr = local[tag]
        if DRY_RUN:
            action = "补镜像标记" if tag in adopt else "刷新正文"
            note("- 发布 `%s` 待%s (dry-run)" % (tag, action))
            continue
        try:
            api(
                "PATCH",
                "/repos/%s/releases/%d" % (TARGET, lr["id"]),
                {
                    "name": rel.get("name") or tag,
                    "body": (rel.get("body") or "") + footer(tag, rel),
                    "prerelease": bool(rel.get("prerelease")),
                },
            )
            if tag in adopt:
                note("- 发布 `%s` 已补镜像标记（原始发布时间 %s）" % (tag, rel.get("published_at")))
            else:
                note("- 发布 `%s` 正文已更新为上游最新版本" % tag)
        except RuntimeError as exc:
            err("更新发布 %s 失败：%s" % (tag, exc))
            continue
        if MIRROR_ASSETS and rel.get("assets"):
            mirror_assets(lr, rel)

    # Asset-only updates: existing mirrored releases whose upstream asset set
    # changed but whose body/title did not.
    for tag in sorted(touched - set(missing) - set(changed) - set(adopt)):
        rel = up.get(tag)
        lr = local.get(tag)
        if not rel or not lr or not rel.get("assets"):
            continue
        if is_protected_tag(tag) or (SKIP_DRAFTS and rel.get("draft")):
            continue
        if _is_mirror_body(lr.get("body") or "", rel.get("body") or ""):
            if DRY_RUN:
                note("- 发布 `%s` 待同步附件 (dry-run)" % tag)
            else:
                mirror_assets(lr, rel)


# ------------------------------------------------------------------ assets ---
def mirror_assets(release: dict, upstream_rel: dict) -> None:
    wd = work_dir() / "assets"
    have = {
        a["name"]: a
        for a in api_paged("/repos/%s/releases/%d/assets" % (TARGET, release["id"]))
    }
    for asset in upstream_rel.get("assets") or []:
        name, size = asset["name"], asset.get("size") or 0
        if name in have:
            if have[name].get("size") == size:
                log("  = asset %s (已存在)" % name)
            else:
                note("  ! asset %s 已存在但大小不同，默认不覆盖" % name)
            continue
        if size > MAX_ASSET_BYTES:
            err("跳过附件 %s：%.1f MiB 超过上限" % (name, size / 1024**2))
            continue
        if DRY_RUN:
            log("  + asset %s (%.1f MiB, dry-run)" % (name, size / 1024**2))
            continue
        dest = wd / str(release["id"]) / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            _download_asset(asset["id"], dest)
            _upload_asset(
                release["id"],
                name,
                dest,
                asset.get("content_type"),
                asset.get("label"),
            )
            log("  + asset %s (%.1f MiB)" % (name, dest.stat().st_size / 1024**2))
        except Exception as exc:  # noqa: BLE001 - keep the run going
            err("镜像附件 %s 失败：%s" % (name, exc))
        finally:
            if dest.exists():
                dest.unlink()
            try:
                dest.parent.rmdir()
            except OSError:
                pass


def _download_asset(asset_id, dest: Path) -> None:
    req = urllib.request.Request(
        "%s/repos/%s/releases/assets/%s" % (API, UPSTREAM, asset_id),
        headers={
            "Authorization": "Bearer " + TOKEN,
            "Accept": "application/octet-stream",
            "User-Agent": "dsh-upstream-mirror",
        },
    )
    with urllib.request.urlopen(req, timeout=300) as resp, dest.open("wb") as fh:
        shutil.copyfileobj(resp, fh, 1024 * 1024)


def _upload_asset(
    release_id: int,
    name: str,
    path: Path,
    content_type: str | None,
    label: str | None,
) -> None:
    query = "name=%s" % urllib.parse.quote(name)
    if label:
        query += "&label=%s" % urllib.parse.quote(label)
    url = "%s/repos/%s/releases/%d/assets?%s" % (
        UPLOAD_API,
        TARGET,
        release_id,
        query,
    )
    data = path.read_bytes()
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Authorization": "Bearer " + TOKEN,
            "Accept": "application/vnd.github+json",
            "Content-Type": content_type or "application/octet-stream",
            "User-Agent": "dsh-upstream-mirror",
        },
    )
    with urllib.request.urlopen(req, timeout=900) as resp:
        resp.read()


# -------------------------------------------------------------------- main ---
def detect(up_b, up_t, up_r, tg_b, tg_t, tg_r):
    branches = sorted(
        n
        for n, sha in up_b.items()
        if not is_protected_branch(n) and tg_b.get(n) != sha
    )
    tags = sorted(
        n
        for n, sha in up_t.items()
        if not is_protected_tag(n) and tg_t.get(n) != sha
    )

    releases, body_updates, asset_updates = [], [], []
    for tag, rel in up_r.items():
        if is_protected_tag(tag):
            continue
        if SKIP_DRAFTS and rel.get("draft"):
            continue
        if tag not in tg_r:
            releases.append(tag)
            continue
        lr = tg_r[tag]
        lb = lr.get("body") or ""
        ub = (rel.get("body") or "").rstrip("\n")
        if MARKER in lb:
            if _release_changed(lr, rel, tag):
                body_updates.append(tag)
        elif ADOPT_EXISTING and lb.rstrip("\n") == ub:
            body_updates.append(tag)

        if MIRROR_ASSETS and rel.get("assets") and _is_mirror_body(lb, ub):
            try:
                target_assets = api_paged(
                    "/repos/%s/releases/%d/assets" % (TARGET, lr["id"])
                )
            except RuntimeError:
                target_assets = []
            upstream_names = {a["name"] for a in rel.get("assets") or []}
            target_names = {a["name"] for a in target_assets}
            if upstream_names != target_names:
                asset_updates.append(tag)

    return (
        branches,
        tags,
        sorted(releases),
        sorted(set(body_updates)),
        sorted(set(asset_updates)),
    )


def main() -> int:
    if not TOKEN:
        print("ERROR: no token (GH_TOKEN / GITHUB_TOKEN)", file=sys.stderr)
        return 2
    if not TARGET:
        print("ERROR: no target repo (GITHUB_REPOSITORY / TARGET_REPO)", file=sys.stderr)
        return 2

    log("upstream: %s" % UPSTREAM)
    log("target  : %s" % TARGET)
    log("dry-run : %s" % DRY_RUN)
    log("allow diverged: %s" % ALLOW_DIVERGED)
    log("adopt existing: %s" % ADOPT_EXISTING)

    up_b, up_t, up_r = collect(UPSTREAM)
    tg_b, tg_t, tg_r = collect(TARGET)
    log(
        "upstream: %d branches, %d tags, %d releases"
        % (len(up_b), len(up_t), len(up_r))
    )
    log(
        "target  : %d branches, %d tags, %d releases"
        % (len(tg_b), len(tg_t), len(tg_r))
    )

    fork_only_branches = sorted(set(tg_b) - set(up_b))
    if fork_only_branches:
        note(
            "- fork 独有分支（保持不动）: "
            + ", ".join("`%s`" % b for b in fork_only_branches)
        )

    fork_only_tags = sorted(set(tg_t) - set(up_t))
    if fork_only_tags:
        note("- fork 独有标签（保持不动）: %d 个" % len(fork_only_tags))

    fork_only_releases = sorted(set(tg_r) - set(up_r))
    if fork_only_releases:
        note("- fork 独有发布（保持不动）: %d 个" % len(fork_only_releases))

    branches, tags, releases, body_updates, asset_updates = detect(
        up_b, up_t, up_r, tg_b, tg_t, tg_r
    )
    has_changes = bool(branches or tags or releases or body_updates or asset_updates)
    log(
        "pending: %d branches, %d tags, %d releases, %d release updates, %d asset updates"
        % (
            len(branches),
            len(tags),
            len(releases),
            len(body_updates),
            len(asset_updates),
        )
    )
    if not has_changes and not FORCE:
        note("- 检测结果: 上游无更新，本次不做任何改动")
        return finish(False)

    if MIRROR_BRANCHES and (branches or FORCE):
        mirror_branches(up_b, tg_b)
    elif not MIRROR_BRANCHES:
        note("- 分支: 已按配置跳过")

    if MIRROR_TAGS and (tags or FORCE):
        mirror_tags(up_t, tg_t)
    elif not MIRROR_TAGS:
        note("- 标签: 已按配置跳过")

    if MIRROR_RELEASES and (releases or body_updates or asset_updates or FORCE):
        mirror_releases(
            up_r,
            tg_r,
            set(body_updates) | set(asset_updates) | set(releases),
        )
    elif not MIRROR_RELEASES:
        note("- 发布: 已按配置跳过")

    if os.environ.get("MIRROR_CLEANUP", "false").lower() == "true":
        log("cleaning work dir ...")
        shutil.rmtree(work_dir(), ignore_errors=True)

    return finish(has_changes)


def finish(has_changes: bool) -> int:
    header = "## 上游镜像结果%s" % ("（dry-run）" if DRY_RUN else "")
    lines = [header, ""] + SUMMARY
    if ERRORS:
        lines += ["", "### 需要关注", ""] + [
            "- " + e.replace(TOKEN, "***") for e in ERRORS
        ]
    text = "\n".join(lines) + "\n"
    log("")
    log(text)
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(text)
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as fh:
            fh.write("has_changes=%s\n" % ("true" if has_changes else "false"))
    return 1 if ERRORS else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        err("未捕获异常：%s" % exc)
        sys.exit(finish(True))
