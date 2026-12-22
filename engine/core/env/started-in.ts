// The first import of a command started by its .sh: back to the folder it was given in, which Bun itself never read.
const FLAG = '--started-in='
const from = process.argv[2]
if (from?.startsWith(FLAG)) {
  process.argv.splice(2, 1)
  if (Bun.argv[2] === from) Bun.argv.splice(2, 1)
  process.chdir(from.slice(FLAG.length))
}
export {}
