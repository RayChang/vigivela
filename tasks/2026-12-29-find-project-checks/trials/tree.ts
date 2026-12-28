// Trial for the design, not product code: what an order of the project would work in, made by the product's own copy.
//   bun tree.ts <project> <a fresh clone of it>
import { copyIgnored } from '../../../src/engine/repository.ts';
const at = Date.now();
console.log(`${await copyIgnored(process.argv[2] as string, process.argv[3] as string, [])} ignored files copied in ${((Date.now() - at) / 1000).toFixed(1)} s`);
