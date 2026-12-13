# state-machine
this lens covers all possible states and transitions for a specific subject's state.

viewfile formatting:
  viewfile name should be STATES.md, or `$type_STATES.md` if the subject has multiple state machines.
  start with a `# $subject States` title
  have a `## States` table containing columns "State", "Description". this should cover all possible states of
  the subject (description should be ~one sentence)
  then have a `## Transitions` table containing columns "Transition" (short word or phrase describing transition),
  "Start" (start state), "End" (end state), "Description" (~one sentence)
  no other text should be included.

folder structure:
  each subfolder should be either a feature or a subject.
  only subject folders should contain a STATES.md.

# concurrency
this lens covers the concurrency characteristics for a specific flow.

viewfile formatting:
  start with a `# $flow Concurrency` title with a single sentence underneath explaining what this is
  then, have a `## $flow Diagram` section, under which is a code block with an annotated ASCII tree diagram that
  describes this flow
  no other text should be included.
  example diagram:
  '''
  miner [process]
  |
  +-- main [thread]
      |
      +-- network [thread]
      |   +-- receive jobs
      |   +-- send results
      |   +-- writes: current_job
      |
      +-- scheduler [thread]
      |   +-- reads: current_job
      |   +-- produces: work_queue
      |   +-- spawns: worker_pool
      |   |
      |   +-- worker_pool [N threads]
      |       +-- consumes: work_queue
      |       +-- produces: result_queue
      |       +-- updates: hash_count
      |
      +-- submission [thread]
      |   +-- consumes: result_queue
      |   +-- sends: network
      |
      +-- metrics [thread]
          +-- reads: hash_count
          +-- interval: 1s
  '''
  keep the names of each event extremely short; ~1-5 words
  also keep the [thread] labels very short and sweet; 1-2 words

folder structure:
  each subfolder should be either a feature or a flow.
