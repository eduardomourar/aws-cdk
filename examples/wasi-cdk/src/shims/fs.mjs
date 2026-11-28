import { Volume, createFsFromVolume } from 'memfs';

const volume = new Volume();
volume.mkdirSync('/tmp', { recursive: true });
volume.mkdirSync('/dev', { recursive: true });

const fs = createFsFromVolume(volume);
const promises = fs.promises;

export default fs;

export const {
  access,
  accessSync,
  appendFile,
  appendFileSync,
  chmod,
  chmodSync,
  close,
  closeSync,
  constants,
  copyFile,
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstat,
  lstatSync,
  mkdir,
  mkdirSync,
  mkdtemp,
  mkdtempSync,
  open,
  openSync,
  readFile,
  readFileSync,
  readdir,
  readdirSync,
  realpath,
  realpathSync,
  rename,
  renameSync,
  rmdir,
  rmdirSync,
  rm,
  rmSync,
  stat,
  statSync,
  unlink,
  unlinkSync,
  writeFile,
  writeFileSync,
} = fs;

export { promises };
