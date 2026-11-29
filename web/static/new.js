// 新建页：手动输入文本、粘贴自动保存、文件上传（从首页移出）。

initTopbar();

// 保存文本（防重复提交：一次只跑一个保存）
let saving = false;
async function saveTextContent(text) {
  if (!text.trim()) { toast('内容不能为空'); return; }
  if (saving) return;
  saving = true;
  try {
    await api('/api/v1/items', { method: 'POST', body: JSON.stringify({ text }) });
    const ta = document.getElementById('pasteText');
    if (ta.value === text) ta.value = '';
    toast('已保存');
  } catch (e) { toast(e.message); }
  finally { saving = false; }
}

// 保存按钮：保存输入框里的文本（手动输入/编辑时用）
document.getElementById('saveTextBtn').addEventListener('click', () => {
  saveTextContent(document.getElementById('pasteText').value);
});

// 输入框里手动粘贴文本：粘贴后自动保存，不用再点保存。
// 只在输入框原本为空时自动保存；框里已有内容时是编辑，不自动存。
document.getElementById('pasteText').addEventListener('paste', e => {
  const ta = e.target;
  const files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) return; // 图片走全局粘贴上传
  if (ta.value !== '') return;
  setTimeout(() => { if (ta.value.trim()) saveTextContent(ta.value); }, 100);
});

// 上传文件（拖拽、选择、粘贴图片共用）
// 大于 8MB 的文件分片上传：单个请求只有 8MB 多一点，不会被反代的请求体上限拦下。
const CHUNK_SIZE = 8 * 1024 * 1024;

function randomUploadID() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

async function uploadFileChunked(file) {
  const total = Math.ceil(file.size / CHUNK_SIZE);
  const uploadID = randomUploadID();
  const filename = file.name || 'file';
  for (let i = 0; i < total; i++) {
    const fd = new FormData();
    fd.append('upload_id', uploadID);
    fd.append('index', String(i));
    fd.append('total', String(total));
    fd.append('total_size', String(file.size));
    fd.append('filename', filename);
    fd.append('file', file.slice(i * CHUNK_SIZE, Math.min(file.size, (i + 1) * CHUNK_SIZE)), filename);
    await apiUpload('/api/v1/uploads/chunk', fd);
    toast('上传中 ' + Math.round(((i + 1) / total) * 100) + '%');
  }
  await api('/api/v1/uploads/complete', {
    method: 'POST',
    body: JSON.stringify({ upload_id: uploadID, filename, total_size: file.size, total_chunks: total }),
  });
}

async function uploadFile(file) {
  try {
    if (file.size > CHUNK_SIZE) {
      await uploadFileChunked(file);
    } else {
      const fd = new FormData();
      fd.append('file', file, file.name || 'pasted-image.png');
      await apiUpload('/api/v1/items', fd);
    }
    toast('已上传 ' + (file.name || '图片'));
  } catch (e) { toast(e.message); }
}

// 拖拽上传
const dz = document.getElementById('dropzone');
['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => {
  e.preventDefault();
  dz.classList.add('over');
}));
['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => {
  e.preventDefault();
  dz.classList.remove('over');
}));
dz.addEventListener('drop', e => {
  const files = e.dataTransfer.files;
  if (files.length) uploadFile(files[0]);
});

// 选择文件上传
document.getElementById('fileInput').addEventListener('change', e => {
  if (e.target.files.length) uploadFile(e.target.files[0]);
  e.target.value = '';
});

// 页面内粘贴图片（Ctrl+V / ⌘V）：剪贴板里有文件时当文件上传
document.addEventListener('paste', e => {
  const files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) {
    e.preventDefault();
    uploadFile(files[0]);
  }
});
