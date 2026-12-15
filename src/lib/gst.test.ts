import { describe, expect, it } from 'vitest';
import { gstState, halfRate, isGstin, previewGst, rupeesInWords, splitGst } from './gst';

describe('gst helpers', () => {
  it('checks a GSTIN', () => {
    expect(isGstin('21ABCDE1234F1Z5')).toBe(true);
    expect(isGstin('21 abcde 1234 f1z5')).toBe(true);
    expect(isGstin('21ABCDE1234F1X5')).toBe(false);
    expect(isGstin('')).toBe(false);
  });
  it('names the state from the GSTIN', () => {
    expect(gstState('21ABCDE1234F1Z5')).toBe('Odisha (21)');
    expect(gstState('99ABCDE1234F1Z5')).toBeNull();
  });
  it('splits GST into CGST + SGST that add up exactly', () => {
    expect(splitGst(28.8)).toEqual({ cgst: 14.4, sgst: 14.4 });
    const odd = splitGst(10.05);
    expect(Math.round((odd.cgst + odd.sgst) * 100)).toBe(1005);
  });
  it('half rate label', () => {
    expect(halfRate(5)).toBe('2.5');
    expect(halfRate(18)).toBe('9');
  });
  it('preview for ₹100 at 5%', () => {
    expect(previewGst(100, 5)).toEqual({ cgst: 2.5, sgst: 2.5, tax: 5, total: 105 });
  });
  it('amount in words (Indian system)', () => {
    expect(rupeesInWords(605)).toBe('Rupees Six Hundred Five only');
    expect(rupeesInWords(546)).toBe('Rupees Five Hundred Forty Six only');
    expect(rupeesInWords(125000)).toBe('Rupees One Lakh Twenty Five Thousand only');
    expect(rupeesInWords(42.5)).toBe('Rupees Forty Two and Fifty Paise only');
  });
});
