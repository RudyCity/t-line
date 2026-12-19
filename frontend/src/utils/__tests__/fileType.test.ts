import { describe, expect, it } from 'vitest';
import { getFileType } from '../fileType';

describe('file type classification', () => {
  it('routes Office documents to the converter-backed preview', () => {
    for (const name of ['report.docx', 'notes.rtf', 'legacy.doc', 'sheet.xlsx', 'data.ods', 'deck.pptx', 'slides.ppsx']) {
      expect(getFileType(name), name).toBe('office');
    }
  });

  it('routes every archive format to the archive browser', () => {
    expect(getFileType('bundle.zip')).toBe('archive');
    expect(getFileType('bundle.RAR')).toBe('archive');
    expect(getFileType('bundle.7z')).toBe('archive');
    expect(getFileType('bundle.tar')).toBe('archive');
    expect(getFileType('bundle.tar.gz')).toBe('archive');
    expect(getFileType('bundle.tgz')).toBe('archive');
    expect(getFileType('notes.txt.gz')).toBe('archive');
  });

  it('keeps formats without a reader classified as binary', () => {
    for (const name of ['bundle.bz2', 'bundle.xz', 'bundle.zst', 'app.exe']) {
      expect(getFileType(name), name).toBe('binary');
    }
  });

  it('leaves the existing media, pdf and text routing untouched', () => {
    expect(getFileType('photo.png')).toBe('image');
    expect(getFileType('clip.mp4')).toBe('video');
    expect(getFileType('voice.mp3')).toBe('audio');
    expect(getFileType('paper.pdf')).toBe('pdf');
    expect(getFileType('main.ts')).toBe('text');
  });
});
