// One diagram of each type Mermaid draws that a document is likely to hold (mermaid.test.js).
export const DIAGRAMS = {
  flowchart: ['flowchart TD', '  A["Lemma 1: $$\\|Tf\\|\\le C\\|f\\|$$"] --> B{Is $$T$$ bounded?}', '  B -->|yes| C[Theorem 3.2]', '  B -->|no| D(["Use the maximal function"])', '  subgraph Appendix', '    E[(Data)] --> F((Limit))', '  end', '  C -.-> E', '  style C fill:#f9f,stroke:#333,stroke-width:4px'],
  sequence: ['sequenceDiagram', '  autonumber', '  participant U as User', '  participant S as Server', '  U->>S: GET /api/paper', '  alt cached', '    S-->>U: 304', '  else changed', '    S-->>U: 200 PDF', '  end', '  Note over U,S: Repeats every 5 s'],
  class: ['classDiagram', '  class Operator {', '    +norm() float', '    -kernel K', '  }', '  Operator <|-- Compact', '  Operator "1" *-- "many" Eigenvalue : has'],
  state: ['stateDiagram-v2', '  [*] --> Idle', '  Idle --> Building : save', '  Building --> Done : ok', '  Done --> [*]'],
  er: ['erDiagram', '  PAPER ||--o{ NOTE : has', '  PAPER { string title PK', '    int year }'],
  gantt: ['gantt', '  title Revision', '  dateFormat YYYY-MM-DD', '  section Proofs', '  Lemma 1 :done, a1, 2026-01-01, 10d', '  Theorem :active, after a1, 20d'],
  pie: ['pie title Time', '  "Proofs" : 60', '  "Writing" : 25'],
  mindmap: ['mindmap', '  root((Paper))', '    Introduction', '    Proofs', '      Lemma 1'],
  gitgraph: ['gitGraph', '  commit', '  branch dev', '  commit', '  checkout main', '  merge dev'],
  timeline: ['timeline', '  title History', '  1990 : First paper', '  2004 : Conjecture : Partial results'],
  quadrant: ['quadrantChart', '  title Papers', '  x-axis Easy --> Hard', '  y-axis Minor --> Major', '  A: [0.3, 0.6]'],
  xychart: ['xychart-beta', '  title "Error"', '  x-axis [1, 2, 3, 4]', '  y-axis "log" 0 --> 10', '  bar [2, 4, 6, 8]'],
  sankey: ['sankey-beta', 'A,B,10', 'A,C,5', 'B,D,7'],
  journey: ['journey', '  title My day', '  section Work', '    Write: 5: Me'],
  chinese: ['flowchart LR', '  甲["引理一：有界性"] --> 乙{成立？}', '  乙 -->|是| 丙[定理]'],
  theme: ["%%{init: {'theme':'forest'}}%%", 'flowchart LR', '  A[Forest <b>bold</b><br/>second line] --> B[Next]'],
};
export const block = (lines) => ['```mermaid', ...lines, '```'].join('\n');
