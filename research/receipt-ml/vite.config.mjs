import path from 'node:path';
import {fileURLToPath} from 'node:url';
import base from '../../ocr-lab/vite.app.config.mjs';
const entry=fileURLToPath(new URL('./engine-research.js',import.meta.url));
const outDir=process.env.RECEIPT_ML_BUILD_DIR;
if(!outDir||!path.isAbsolute(outDir))throw Error('absolute RECEIPT_ML_BUILD_DIR required');
export default {...base,build:{...base.build,lib:{...base.build.lib,entry},outDir}};
