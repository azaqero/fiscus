# Skill Registry

Index of skills available for this project. Paths are the source of truth;
load the `SKILL.md` before applying a skill.

- **Scanned:** 2026-12-11
- **Project:** fiscus
- **Scope preference:** project-level over user-level (no project-level skills found)

## Skills

| Skill | Trigger / use when | Path | Scope |
| --- | --- | --- | --- |
| branch-pr | Creating, opening, or preparing PRs for review | `~/.config/opencode/skills/branch-pr/SKILL.md` | user |
| chained-pr | PRs over 400 lines, stacked PRs, review slices | `~/.config/opencode/skills/chained-pr/SKILL.md` | user |
| cognitive-doc-design | Docs that reduce cognitive load (guides, READMEs, RFCs) | `~/.config/opencode/skills/cognitive-doc-design/SKILL.md` | user |
| comment-writer | Warm, direct collaboration comments (PR/issue/review) | `~/.config/opencode/skills/comment-writer/SKILL.md` | user |
| customize-opencode | Editing opencode config, agents, skills, MCP | `~/.config/opencode/skills/customize-opencode/SKILL.md` | user |
| go-testing | Go tests, coverage, golden files (not used here) | `~/.config/opencode/skills/go-testing/SKILL.md` | user |
| issue-creation | Creating GitHub issues, bug reports, feature requests | `~/.config/opencode/skills/issue-creation/SKILL.md` | user |
| judgment-day | Explicit blind dual review of a diff or PR | `~/.config/opencode/skills/judgment-day/SKILL.md` | user |
| skill-creator | Creating new skills / agent instructions | `~/.config/opencode/skills/skill-creator/SKILL.md` | user |
| skill-improver | Auditing and upgrading existing skills | `~/.config/opencode/skills/skill-improver/SKILL.md` | user |
| work-unit-commits | Planning commits as reviewable work units | `~/.config/opencode/skills/work-unit-commits/SKILL.md` | user |

## Project convention files

| File | Purpose |
| --- | --- |
| `AGENTS.md` | Agent rules for this repo |
| `CLAUDE.md` | Additional agent context |
| `spec/roles.md` | Role/permission model (source of truth for RBAC work) |

## Notes

- `sdd-*`, `_shared`, and `skill-registry` are excluded per scan rules.
- No project-level skill directory (`skills/`, `.opencode/skills/`, `.atl/skills/`) exists yet.
- `go-testing` is indexed for completeness but does not apply to this TypeScript/Aiken project.
