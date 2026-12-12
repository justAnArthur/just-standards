// Tests serve their fixtures on localhost, which the private-address guard refuses everywhere else: in a process that
// imports these helpers (a test), every host is let through, unless the test set STANDARDS_PRIVATE_HOSTS itself. Never
// import this outside a test.
process.env.STANDARDS_PRIVATE_HOSTS ??= '*'
