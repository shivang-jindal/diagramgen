# Release flow with a decision, a labeled branch and a cycle back to start
flow
start[Build] -> test{Tests pass?}
test --yes--> deploy[Deploy]
test --no--> fix[Fix bugs] -> start
deploy -> done((Done))
