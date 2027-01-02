# HeLa MCP Ecosystem: Workflows & Integration Guide

![Blotcat Workflows Orchestration](../assets/blotcat-workflows.jpg)

This document defines the standard operational workflows and cross-MCP coordination patterns enabled by the **HeLa MCP Ecosystem**.

---

## 1. Architectural Foundation: Dual-Backbone Coordination

Every profile in the HeLa MCP Ecosystem is anchored by two coordinating backbone servers:

```mermaid
flowchart TB
    Agent["Agent / LLM Orchestrator"]

    Mitosis["HeLa Mitosis<br/>(Orchestrator)<br/>- Dynamic Routing<br/>- Step Reasoning<br/>- Tool Planning"]
    Genome["HeLa Genome<br/>(State & Memory)<br/>- Knowledge Graph<br/>- Entities / Relations<br/>- Observations"]

    Membrane["HeLa Membrane<br/>Workspace FS"]
    Nucleus["HeLa Nucleus<br/>Command Exec"]
    Ribosome["HeLa Ribosome<br/>PTY Harness"]
    Enzyme["HeLa Enzyme<br/>Research / Wiki"]
    Cytosol["HeLa Cytosol<br/>Browser + Vision"]

    Agent --> Mitosis & Genome
    Mitosis <-->|"Shared Context"| Genome
    Mitosis & Genome --> Membrane & Nucleus & Ribosome & Enzyme & Cytosol
```

- **HeLa Mitosis (`hela-mitosis`)**: Acts as the cognitive orchestrator. It decomposes complex prompts, analyzes tool performance, and runs Needle-backed `sequentialthinking` step-by-step logic (each thought is an observe → decide → execute agent step recorded in AgentState).
- **HeLa Genome (`hela-genome`)**: Acts as the persistent project memory. It stores entities, relations, observations, and session milestones in `memory.db`.

---

## 2. Canonical Workflows Catalog

### Workflow A: Autonomous Feature Engineering

**Primary Profiles**: `dev-workspace`, `headless-server`
**Components**: `hela-genome` → `hela-mitosis` → `hela-membrane` → `hela-nucleus` → `hela-genome`

```mermaid
sequenceDiagram
    participant Agent
    participant Genome as HeLa Genome
    participant Mitosis as HeLa Mitosis
    participant Membrane as HeLa Membrane
    participant Nucleus as HeLa Nucleus

    Agent->>Genome: get_session_context / search_nodes(task)
    Genome-->>Agent: Previous architecture & constraints
    Agent->>Mitosis: analyze_with_sequential_thinking(feature_req)
    Mitosis-->>Agent: Step-by-step implementation plan
    Agent->>Membrane: read_file / write_file(source_code)
    Membrane-->>Agent: Code written to workspace
    Agent->>Nucleus: execute_command("npm test" / "pytest")
    Nucleus-->>Agent: Test run output
    Agent->>Genome: memory_edit(action="add_observations", observations=[…])
```

#### Step-by-Step Tool Sequence:
1. **Context Restoration**: Call `get_session_context` on `hela-genome` to retrieve active architectural decisions and dependencies.
2. **Decomposition**: Call `llm_decompose_task` or `sequentialthinking` on `hela-mitosis` to generate an execution plan.
3. **Workspace Modification**: Call `read_file` and `write_file` on `hela-membrane` to apply minimal, production-ready code changes.
4. **Validation**: Call `execute_command` on `hela-nucleus` (or `rtk` wrapper) to run automated unit tests.
5. **State Recording**: Call `memory_edit` on `hela-genome` to commit progress to the knowledge graph.

---

### Workflow B: Deep Research & Architecture Synthesis

**Primary Profiles**: `research`, `dev-workspace`
**Components**: `hela-enzyme` → `hela-cytosol` → `hela-mitosis` → `hela-genome` → `hela-membrane`

```mermaid
sequenceDiagram
    participant Agent
    participant Enzyme as HeLa Enzyme
    participant Cytosol as HeLa Cytosol
    participant Mitosis as HeLa Mitosis
    participant Genome as HeLa Genome
    participant Membrane as HeLa Membrane

    Agent->>Enzyme: wikipedia_search / google_search(query)
    Enzyme-->>Agent: Structured technical summaries & citations
    Agent->>Cytosol: browser_navigate(spec_url) -> browser_get_content(format=markdown)
    Cytosol-->>Agent: Live technical documentation content
    Agent->>Mitosis: llm_summarize(extracted_data)
    Mitosis-->>Agent: Synthesized architectural comparison
    Agent->>Genome: memory_edit(action="create_entities") + memory_edit(action="add_observations")
    Agent->>Membrane: write_file("docs/architecture/spec-x.md")
```

#### Step-by-Step Tool Sequence:
1. **Knowledge Retrieval**: Query `wikipedia_search` or `google_search` via `hela-enzyme` for background literature and reference APIs.
2. **Live Web Extraction**: Use `browser_navigate` and `browser_get_content(format=markdown)` via `hela-cytosol` to extract documentation from official docs sites.
3. **Synthesis**: Run `llm_summarize` and `analyze_with_sequential_thinking` on `hela-mitosis` to synthesize key architectural trade-offs.
4. **Knowledge Ingestion**: Call `memory_edit` on `hela-genome` linking findings to existing system components.
5. **Artifact Generation**: Save the final report using `write_file` on `hela-membrane`.

---

### Workflow C: End-to-End Web Feature with Design & Browser Verification

**Primary Profiles**: `web-devops`, `dev-workspace`
**Components**: `hela-phenotype` → `hela-membrane` → `hela-nucleus` → `hela-cytosol` → `hela-genome`

```mermaid
sequenceDiagram
    participant Agent
    participant Phenotype as HeLa Phenotype
    participant Membrane as HeLa Membrane
    participant Nucleus as HeLa Nucleus
    participant Cytosol as HeLa Cytosol
    participant Genome as HeLa Genome

    Agent->>Phenotype: design_tokens(action="theme") / design_tokens(action="tailwind")
    Phenotype-->>Agent: Design tokens & OKLCH color palette
    Agent->>Membrane: write_file("tailwind.config.js" & component files)
    Agent->>Nucleus: execute_command("npm run dev")
    Nucleus-->>Agent: Local dev server active on port 3000
    Agent->>Cytosol: browser_navigate("http://localhost:3000") -> browser_screenshot
    Cytosol-->>Agent: Rendered screenshot, accessibility tree, and Mirage visual analysis
    Agent->>Genome: memory_edit(action="add_observations", observations=["Design verified on DOM & visual snapshot"])
```

#### Step-by-Step Tool Sequence:
1. **Design System Token Generation**: Call `design_tokens`, `palette`, or `logo_workflow` on `hela-phenotype`.
2. **Component Implementation**: Write JSX/Tailwind files using `write_file` on `hela-membrane`.
3. **Dev Server Launch**: Launch background local web server using `execute_command` on `hela-nucleus`.
4. **Visual & Accessibility Verification**: Navigate to `http://localhost:3000` via `browser_navigate` on `hela-cytosol`, verify DOM via `browser_get_content(format=axtree)`, take a visual snapshot with `browser_screenshot`, and use `browser_visual_analyze` when the rendered image needs scene, text, object, or layout interpretation. Use `browser_image_analyze` for a standalone image that does not come from an active browser page.
5. **Milestone Recording**: Save verification screenshot path and milestone to `hela-genome`.

> **Live Production References Generated by HeLa Phenotype (`the-designer`):**
> * [Ellis UI Archive / The Collection](https://demo-designer.glassgallery.my.id/) — 24 bespoke anti-slop design systems (*Game Boy 8-bit, Top Secret Dossier, Nutrition Facts, Library Card, Gothic Tome, Swiss Archival*).

---

### Workflow D: Mobile App Test Automation & Verification

**Primary Profiles**: `android-testing`, `all`
**Components**: `hela-genome` → `hela-nucleus` → `hela-receptor` → `hela-genome`

```mermaid
sequenceDiagram
    participant Agent
    participant Genome as HeLa Genome
    participant Nucleus as HeLa Nucleus
    participant Receptor as HeLa Receptor

    Agent->>Genome: get_session_context (device test suite)
    Agent->>Nucleus: execute_command("adb devices")
    Nucleus-->>Agent: Connected device ID detected
    Agent->>Receptor: start_session(deviceId) -> ui_dump
    Receptor-->>Agent: XML/axtree hierarchy of active mobile screen
    Agent->>Receptor: tap(element_id) / input_text("user_input")
    Receptor-->>Agent: UI transition complete
    Agent->>Receptor: screenshot("artifacts/test-pass.png")
    Agent->>Genome: memory_edit(action="add_observations", observations=["Mobile flow X verified on physical Android"])
```

#### Step-by-Step Tool Sequence:
1. **Device Discovery**: Call `device_list` on `hela-receptor` or `execute_command("adb devices")` on `hela-nucleus`.
2. **Session Initialization**: Call `start_session` on `hela-receptor`.
3. **UI Hierarchy Inspection**: Call `ui_dump` or `ui_find_element` to inspect Android view hierarchy token-efficiently via XML rather than screenshots.
4. **Interaction**: Execute `tap`, `input_text`, `scroll`, or `key_event` to execute test scenario.
5. **Visual Proof & Persistence**: Call `screenshot` and record test result observation in `hela-genome`.

---

### Workflow E: Autonomous 3D Asset Creation & Render Pipeline

**Primary Profiles**: `3d-modeling`, `all`
**Components**: `hela-genome` → `hela-mitosis` → `hela-plastid` → `hela-membrane` → `hela-genome`

```mermaid
sequenceDiagram
    participant Agent
    participant Genome as HeLa Genome
    participant Mitosis as HeLa Mitosis
    participant Plastid as HeLa Plastid
    participant Membrane as HeLa Membrane

    Agent->>Genome: search_nodes("3D Assets")
    Agent->>Mitosis: generate_route_suggestions("Procedural chair generation")
    Agent->>Plastid: generate_modeling_plan("Modern lounge chair")
    Plastid-->>Agent: Phased Python Blender script
    Agent->>Plastid: execute_blender_code(script) -> render_output
    Plastid-->>Agent: High-resolution render output PNG
    Agent->>Plastid: save_blend("assets/chair.blend")
    Agent->>Genome: memory_edit(action="add_observations", observations=["Generated 3D chair asset and render"])
```

#### Step-by-Step Tool Sequence:
1. **Asset Requirement Analysis**: Retrieve scene requirements from `hela-genome`.
2. **Plan Synthesis**: Call `generate_modeling_plan` on `hela-plastid`.
3. **Procedural Execution**: Run `execute_blender_code` to generate geometry, apply materials, and setup lights.
4. **Render Output**: Trigger `render_output` and `get_fast_feedback` for visual QA.
5. **Persistence**: Save `.blend` file via `save_blend` and register the asset entity in `hela-genome`.

---

### Workflow F: Long-Horizon Complex Refactor with PTY Harness

**Primary Profiles**: `dev-workspace`, `headless-server`
**Components**: `hela-ribosome` → `hela-nucleus` → `hela-genome`

```mermaid
sequenceDiagram
    participant Agent
    participant Ribosome as HeLa Ribosome
    participant Nucleus as HeLa Nucleus
    participant Genome as HeLa Genome

    Agent->>Ribosome: session_spawn("long-build", "mvn clean install -T 4")
    Ribosome-->>Agent: Session spawned (ID: sess-101)
    Agent->>Ribosome: session_read("sess-101") (bounded polling)
    Ribosome-->>Agent: Streamed stdout/stderr chunk
    Agent->>Nucleus: execute_command("git status")
    Agent->>Genome: memory_edit(action="add_observations", observations=["Long refactor build verified via PTY session"])
    Agent->>Ribosome: session_close("sess-101")
```

#### Step-by-Step Tool Sequence:
1. **Interactive Session Creation**: Call `session_spawn` on `hela-ribosome` for interactive, long-running processes (compilers, debuggers, REPLs).
2. **Session Monitoring**: Read process output with `session_read` or send input with `session_write`.
3. **Session Termination**: Clean up process with `session_close`.
4. **Memory Recording**: Log completed refactor state to `hela-genome`.

---

### Workflow G: High-Integrity Dataset Transformation

**Primary Profiles**: `dev-workspace`, `headless-server`, `web-devops`, `3d-modeling`, `all`
**Components**: `hela-genome` → `hela-nucleus` → `hela-membrane` → `hela-nucleus` → `hela-genome`

Use this when a transformation must not lose data: training sets, sequences, measurements. A file can keep valid syntax and its row count while the payload disappears, and inside `hela.pipe` nobody reads the intermediate output. The gate is therefore a deterministic check between the transform and its consumer.

```mermaid
sequenceDiagram
    participant Agent
    participant Genome as HeLa Genome
    participant Nucleus as HeLa Nucleus
    participant Membrane as HeLa Membrane

    Agent->>Nucleus: execute_command(baseline script)
    Nucleus-->>Agent: Source SHA-256, record count, payload bytes
    Agent->>Genome: memory_edit(action="create_entities")
    Note over Nucleus,Membrane: One hela.pipe call with onError "stop"
    Agent->>Nucleus: execute_command(transform script)
    Nucleus->>Membrane: verify_dataset_integrity(source, target)
    Membrane->>Nucleus: execute_command(consumer), only after status ok
    Nucleus-->>Agent: Pipe result
    Agent->>Genome: memory_edit(action="add_observations")
```

#### Step-by-Step Tool Sequence:
1. **Baseline**: Put an unchanged copy of the source in a new run directory. Run a local script through `execute_command` that writes `baseline.json` with the source SHA-256, record count and payload bytes. Record the measured values in `hela-genome` before transforming:

```json
{
  "action": "create_entities",
  "entities": [
    {
      "name": "dataset-run:run-001",
      "entityType": "resource",
      "observations": [
        "source=/srv/dataset-run/run-001/source.jsonl",
        "source_sha256=<measured>",
        "records=<measured>; sequence_bytes=<measured>",
        "transform=transform_dataset.py@<git revision>; expected_target=target.jsonl"
      ]
    }
  ]
}
```

2. **Transform, verify, consume**: Send the steps as one `hela.pipe` call. Never ask a model to rewrite dataset rows in chat.

```json
{
  "onError": "stop",
  "steps": [
    {
      "cell": "hela-nucleus",
      "tool": "execute_command",
      "args": {
        "command": "python3 transform_dataset.py --manifest baseline.json --source source.jsonl --target target.jsonl",
        "workingDirectory": "/srv/dataset-run/run-001",
        "timeout": 600000,
        "useRtk": false
      }
    },
    {
      "cell": "hela-membrane",
      "tool": "verify_dataset_integrity",
      "args": {
        "sourcePath": "/srv/dataset-run/run-001/source.jsonl",
        "targetPath": "/srv/dataset-run/run-001/target.jsonl",
        "requiredFields": [
          "sequence"
        ],
        "minPayloadRatio": 1,
        "allowRowDelta": false
      }
    },
    {
      "cell": "hela-membrane",
      "tool": "write_file",
      "args": {
        "path": "/srv/dataset-run/run-001/verification.json",
        "content": "{{prev}}"
      }
    },
    {
      "cell": "hela-nucleus",
      "tool": "execute_command",
      "args": {
        "command": "python3 consume_dataset.py --verification verification.json --input target.jsonl",
        "workingDirectory": "/srv/dataset-run/run-001",
        "timeout": 600000,
        "useRtk": false
      }
    }
  ]
}
```

3. **Record the outcome**: After a successful pipe, add the values the verifier reported. If the pipe failed, record that from your error path; a stopped pipe runs no later step.

```json
{
  "action": "add_observations",
  "observations": [
    {
      "entityName": "dataset-run:run-001",
      "contents": [
        "verification=ok; fields=sequence; minPayloadRatio=1; allowRowDelta=false",
        "target_sha256=<reported>; records=<reported>; sequence_bytes=<reported>"
      ]
    }
  ]
}
```

The Python scripts are yours to write and review; HeLa does not ship them. They need to do the following:

- `transform_dataset.py` checks the source against `baseline.json`, writes to a temporary file, renames it to `target.jsonl` once complete, and exits nonzero on any problem.
- `consume_dataset.py` reads `verification.json` (the report is under `.data` when `HELA_ENVELOPE=true`), requires `status: "ok"`, reads `target.jsonl` once, compares the SHA-256 of those bytes with `target.sha256`, and uses those same bytes instead of opening the file again. It fails if the report is missing, so use a new run directory each time. This also covers a failed `write_file` step, which the envelope can report as a success.

#### Why the gate holds
- **`onError: "stop"`**: A nonzero exit or failed verification ends the pipe before the consumer runs. Stop is the default; state it anyway. With `"continue"` the consumer runs after a failure.
- **`useRtk: false`**: Keeps hashes and counts free of RTK rewriting and summaries. If a local policy requires an `rtk` prefix, `rtk bypass` runs the command unfiltered. Output can still be cut at `MAX_OUTPUT_SIZE`, which is reported as `truncated` and `degraded`; a degraded step does not stop the pipe. Keep stdout short and put data in files.
- **`{{prev}}`** inserts the whole previous result. There is no `{{prev.field}}` syntax.

#### Limits
- `execute_command` defaults to a 30-second timeout and accepts at most 600000 ms. For longer jobs, run the transform in a `hela-ribosome` session and start the pipe at the verifier. A timeout stops the shell, but a child process may live on and still write `target.jsonl`; start again in a new run directory.
- The verifier checks record counts, field completeness and payload bytes per record. It does not prove that values are correct: same-length substitutions and reordered records pass. Put exact ID and sequence checks in your scripts.
- `minPayloadRatio` defaults to 0.5, which allows half the payload to go. Use 1 when nothing may shrink, and name the payload fields, because one sound column says nothing about another.
- Inputs are uncompressed UTF-8 JSON, JSONL, CSV, TSV or FASTA files, up to 64 MiB and 1,000,000 records each. Larger files fail rather than being sampled.
- Both paths are read on the membrane host. Copy the output of a remote transform there first.
- The pipe is not a transaction: a file can change after it was verified, which is why the consumer rechecks the hash.
- Genome observations can be edited and deleted. They are a log, not tamper-proof evidence.
- `research` has membrane and genome but no nucleus, so it can verify an existing pair but not run the transform. `minimal` and `android-testing` have no membrane. A read-only token can run the verifier, but not `execute_command`, `write_file` or `memory_edit`.

---

## 3. Best Practices & Token Economy

1. **Structured Memory Over Raw History**: Always record key findings and milestones to `hela-genome` so subsequent agent turns do not need to re-read thousands of lines of raw logs.
2. **Hierarchy Inspection Over Full Screenshots**: For web (`hela-cytosol`) and mobile (`hela-receptor`), prefer accessibility trees and XML dumps for element location, reserving bitmap screenshots for final visual verification.
3. **Fail-Fast Pre-Validation**: Always verify prerequisite binary availability via `node setup.mjs doctor` before launching complex cross-MCP pipelines.
