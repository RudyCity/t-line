import { describe, expect, it } from 'vitest';
import { getFileType } from '../fileType';

describe('file type classification', () => {
  it('routes Office documents to the converter-backed preview', () => {
    for (const name of ['report.docx', 'notes.rtf', 'legacy.doc', 'sheet.xlsx', 'data.ods', 'deck.pptx', 'slides.ppsx']) {
      expect(getFileType(name), name).toBe('office');
    }
  });

  it('routes ZIP and RAR to the archive browser', () => {
    expect(getFileType('bundle.zip')).toBe('archive');
    expect(getFileType('bundle.RAR')).toBe('archive');
  });

  it('keeps formats without a reader classified as binary', () => {
    for (const name of ['bundle.7z', 'bundle.tar', 'bundle.gz', 'app.exe']) {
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
