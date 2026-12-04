# Aetheryon — Visual Asset Pipeline

> Status: foundation in progress. No images have been generated yet. An asset counts as generated only when a real file exists in storage with an `AssetVersion` row pointing at it.

## 1. Principles

1. **Every asset is a game entity.** Assets attach to a catalog slot (e.g. `buildings/barracks`, `creatures/mounts/2`) of a specific subrace. There are no free-floating illustrations.
2. **Identity first, images second.** Each of the 144 subraces has a *visual identity profile* (palette, materials, architecture, anatomy, magic, flora, fauna, atmosphere). Every prompt is composed from it, so all assets of a subrace share one visual language.
3. **No recolours.** Profiles must differ in materials, silhouettes and anatomy, not only colours. The content validator rejects identical palettes and identical material sets.
4. **Prompts are code, not strings in components.** A pure, deterministic prompt engine (`@aetheryon/asset-engine`) composes: global art direction → race foundation → subrace identity → kingdom culture → category preset (camera, framing, background) → slot description → tier / rarity / view → negative prompt.
5. **Nothing paid runs without approval.** Generation is queued as *batches* that wait in `AWAITING_APPROVAL` with an estimated cost until an administrator approves them. Concurrency and spend caps are enforced by the worker.
6. **Reproducible where possible.** Every version stores provider, model, seed, full prompt, negative prompt and a hash of the inputs.
7. **Secrets stay server-side.** Provider keys live only in the API/worker. The browser never calls a provider.
8. **Divine collections are sealed.** Aevaryn, the divine orders and Vael'Unar have their own restricted identity data and are never shown in the player app. The admin dashboard will show them only to roles with `lore:read:sealed`, once auth exists.

## 2. Foundational catalog (per subrace)

| Group               | Slots | Notes                                            |
| ------------------- | ----: | ------------------------------------------------ |
| Buildings           |    16 | 5 upgrade tiers each (tier art = separate versions) |
| Civilians           |     6 | age / gender / class variants as versions        |
| Military units      |    12 | 11 shared roles + 1 subrace-exclusive legendary unit |
| Wild animals        |     8 |                                                  |
| Magical creatures   |    12 |                                                  |
| Mounts              |     6 |                                                  |
| Legendary creatures |     3 |                                                  |
| Bosses              |     3 |                                                  |
| Weapons             |    12 | 5 rarities                                       |
| Armour sets         |     6 | 5 rarities                                       |
| Royal characters    |     4 | one set per kingdom                              |
| Sacred artifacts    |     6 |                                                  |
| Siege structures    |     4 |                                                  |
| Heraldry            |     3 | flag, coat of arms, military banner              |
| **Total**           | **101** | × 144 subraces = **14,544** foundational designs |

The catalog is data (`packages/asset-engine/src/catalog.ts`); adding a slot does not require UI changes.

## 3. Category presets

**Gameplay sprites use a strict 90-degree top-down orthographic camera** (see RTS_ARCHITECTURE.md). Angled presets exist only for concept and reference art, are labelled as such in the prompt, and must never be used as in-game sprites.

| Preset    | Gameplay camera (default)                         | Canvas      | Concept camera (`purpose: "concept"`) |
| --------- | ------------------------------------------------- | ----------- | ------------------------------------- |
| building  | straight down at the roof, footprint on tile grid | 1024 × 1024 | isometric ¾                           |
| character | from directly above; 8 facings                    | 512 × 512   | full-body ¾ front                     |
| creature  | from directly above; 8 facings                    | 768 × 768   | full-body ¾ side                      |
| item      | flat icon                                         | 512 × 512   | hero view                             |
| heraldry  | flat front                                        | 1024 × 1024 | flat front                            |

Facings: north, northeast, east, southeast, south, southwest, west, northwest (map north = image top). Animation states (idle, walk, run, attack, cast, gather, construct, hit, death) are further versions of the same slot, packed into sprite sheets and atlases.

## 4. Storage layout

Object keys are produced by `assetKey()`, never assembled by hand:

```
{race}/{subrace}/{group}/{slot}/[tier-0N/][view/]v{version}.{ext}
humans/imperial-humans/buildings/castle/tier-01/v3.webp
aevaryn/… (restricted bucket prefix, separate ACL)
```

Metadata lives in PostgreSQL (`Asset`, `AssetVersion`, `GenerationBatch`, `GenerationJob`); files live in S3-compatible storage behind a CDN.

## 5. Lifecycle

```
Slot ──▶ Asset (one per slot+tier+view) ──▶ AssetVersion v1..vN
                                             │ status: GENERATED → IN_REVIEW → APPROVED | REJECTED
                                             └ PUBLISHED (exactly one published version per Asset)
GenerationBatch (AWAITING_APPROVAL → APPROVED → RUNNING → DONE | CANCELLED)
  └ GenerationJob (QUEUED → RUNNING → SUCCEEDED | FAILED), costCents recorded per job
```

## 6. Validation

Automated (before human review):
- Prompt guard: authored descriptions may not contain banned-technology terms (firearms, robots, machinery, steampunk, cyberpunk, electronics, modern vehicles and materials).
- Image checks (Sharp, in the worker): dimensions, alpha channel present where required, no fully opaque border (cropping heuristic), file size budget.
- Duplicate detection: perceptual hash compared against approved assets of other subraces.

Human review: racial and subrace identity, anatomy, perspective, lighting, materials, scale, no text or watermarks.

## 7. Roadmap

1. ✅ Visual identity schema; outline profiles for all 144 subraces; complete reference profiles for Valdoria, Aelthalas, Sylvarion, Isilvar.
2. ✅ Catalog, prompt engine, storage keys, prompt guard (pure package, tested).
3. ✅ DB models for assets, versions, batches and jobs.
4. ✅ Development-only prompt workbench at `/admin/assets`.
5. ⬜ NestJS asset module: upload, provider adapters (OpenAI Images, ComfyUI/FLUX), batch approval, BullMQ worker with spend caps.
6. ⬜ Sharp pipeline: background removal hook, trimming, WebP/AVIF, atlas and sprite sheets.
7. ⬜ Review UI: compare versions, approve, reject, publish, assign to entities; cost and progress tracking.
8. ⬜ Reference subrace: complete the Valdoria asset set end to end, then lock rendering standards.
9. ⬜ Remaining subraces; then the sealed Aevaryn and Vael'Unar collections.
