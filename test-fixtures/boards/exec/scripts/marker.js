// Writes a marker file (argv[2]): proves the script ran.
require('node:fs').writeFileSync(process.argv[2], 'ran');
