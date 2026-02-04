
import { GoogleGenerativeAI } from "@google/generative-ai";
import { GlossaryTerm, Project, Chapter } from "../types";

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Get API key from environment or localStorage
const getApiKey = (): string => {
  if (typeof window !== 'undefined') {
    return localStorage.getItem('GEMINI_API_KEY') || '';
  }
  return import.meta.env.VITE_GEMINI_API_KEY || '';
};

function decode(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

const cleanJson = (text: string) => {
  if (!text) return "{}";
  let cleaned = text.trim();
  if (cleaned.startsWith('```json')) cleaned = cleaned.replace(/^```json/, '');
  if (cleaned.startsWith('```')) cleaned = cleaned.replace(/^```/, '');
  if (cleaned.endsWith('```')) cleaned = cleaned.replace(/```$/, '');
  return cleaned.trim();
};

/**
 * Xây dựng hướng dẫn hệ thống với "Khóa thuật ngữ" (Terminology Lock)
 */
const buildQTranslateProInstruction = (glossary: GlossaryTerm[]) => {
    const glossaryJson = JSON.stringify(glossary.reduce((acc, curr) => ({ ...acc, [curr.term]: curr.definition }), {}));

    return `Bạn là hệ thống QTranslate Pro - Trình dịch tiểu thuyết mạng cao cấp.

【MỤC TIÊU】
Dịch văn bản từ Hán/Nhật sang Tiếng Việt với chất lượng chuyên nghiệp, duy trì tính nhất quán, tự nhiên và hấp dẫn cho bạn đọc.

【RÀNG BUỘC HỆ THỐNG】
1. 🔐 KHÓA THUẬT NGỮ (Bắt buộc):
   ${glossaryJson}
   - Luôn luôn sử dụng các thuật ngữ này, không được thay đổi hoặc bỏ qua.
   - Nếu không tìm thấy, hãy dịch một cách tự nhiên nhất.

2. 🎨 PHONG CÁCH:
   - Văn phong tiểu thuyết mạng Việt Nam hiện đại, chuyên nghiệp
   - Thích hợp cho: Tiên hiệp, Kiếm hiệp, Ngôn tình, Hệ thống, Dị thế
   - Câu văn mượt mà, thoát ý, tránh cứng nhắc theo Hán Việt thuần túy
   - Sử dụng từ ngữ sống động, giàu cảm xúc phù hợp với bối cảnh

3. 📚 ĐẶC BIỆT:
   - Dịch các tiêu đề chương sinh động, hấp dẫn bạn đọc
   - Giữ lại các onomatopoeia, thoại độc thoại tự nhiên
   - Dịch từng tác phẩm, chiêu thức, địa danh nhất quán
   - Xử lý biểu cảm nước ngoài phù hợp với văn hóa Việt

4. 🚫 TRÁNH:
   - Không giải thích, chỉ dịch
   - Không dịch quá thoáng hay quá chặt
   - Không sử dụng từ lóng không phù hợp
   - Không thêm nội dung không có trong bản gốc

5. 📋 ĐỊNH DẠNG:
   - Trả về bản dịch gọn gàng, không có ghi chú
   - Giữ đúng cấu trúc, dấu câu của bản gốc
   - Nếu yêu cầu JSON, đảm bảo đúng format`;
};

/**
 * Tự động trích xuất quy tắc mới từ ngữ cảnh bản dịch
 */
export const extractNewRules = async (original: string, translated: string): Promise<Partial<GlossaryTerm>[]> => {
    const apiKey = getApiKey();
    if (!apiKey) {
        console.warn("API key not configured");
        return [];
    }
    
    try {
        const ai = new GoogleGenerativeAI(apiKey);
        const model = ai.getGenerativeModel({ model: 'gemini-2.0-flash' });
        const prompt = `Phân tích cặp bản gốc và bản dịch sau, trích xuất các thuật ngữ quan trọng cần lưu vào glossary:

【BẢN GỐC】
${original}

【BẢN DỊCH】
${translated}

Trích xuất các cặp (term, definition) cho các yếu tố:
- Tên nhân vật, tên riêng
- Chiêu thức, kỹ năng, pháp thuật
- Địa danh, tổ chức
- Thứ hạng, cấp độ
- Tiền tệ, đơn vị

Trả về mảng JSON: [{"term": "từ gốc", "definition": "dịch tương ứng"}]
Chỉ trả JSON, không giải thích.`;
        
        const res = await model.generateContent({
            contents: [{ role: "user", parts: [{ text: prompt }] }]
        });
        const cleaned = cleanJson(res.response.text() || "[]");
        return JSON.parse(cleaned);
    } catch (e: any) {
        console.error("Extract rules error:", e.message);
        return [];
    }
};

export const translateText = async (text: string, lang: string = 'Vietnamese', glossary: GlossaryTerm[] = []) => {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("API key không được cấu hình. Vui lòng nhập Gemini API key trong Settings.");
  }
  
  try {
    const ai = new GoogleGenerativeAI(apiKey);
    const model = ai.getGenerativeModel({ model: 'gemini-2.0-flash', systemInstruction: buildQTranslateProInstruction(glossary) });
    
    const prompt = `Dịch đoạn văn sau sang Tiếng Việt:

【BẢN GỐC】
${text}

Yêu cầu:
- Dịch tự nhiên, sinh động, phù hợp với phong cách tiểu thuyết mạng
- Tuân thủ strictly các thuật ngữ đã khóa
- Không thêm bất kỳ ghi chú hay giải thích nào
- Chỉ trả về bản dịch, không có "【BẢN DỊCH】" hay nhãn khác`;

    const res = await retryWithBackoff(() => model.generateContent({
      contents: [{ role: "user", parts: [{ text: prompt }] }]
    }));
    return res.response.text()?.trim() || "";
  } catch (e: any) {
    console.error("Translation error:", e.message);
    throw e;
  }
};

export const translateChapter = async (chapter: Chapter, project: Project, glossary: GlossaryTerm[]): Promise<{ title: string, content: string }> => {
    const apiKey = getApiKey();
    if (!apiKey) {
        throw new Error("API key không được cấu hình. Vui lòng nhập Gemini API key trong Settings.");
    }
    
    try {
        const ai = new GoogleGenerativeAI(apiKey);
        
        const systemInstruction = buildQTranslateProInstruction(glossary) + `

【DỊCH CHƯƠNG】
Yêu cầu trả về JSON với cấu trúc:
{
  "title": "Tiêu đề dịch - sinh động, hấp dẫn",
  "content": "Nội dung dịch hoàn chỉnh"
}`;
        
        const model = ai.getGenerativeModel({ 
            model: 'gemini-2.0-flash',
            systemInstruction: systemInstruction
        });
        
        const prompt = `Dịch chương tiểu thuyết sau sang Tiếng Việt:

【TIÊU ĐỀ GỐC】
${chapter.titleOriginal}

【NỘI DUNG GỐC】
${chapter.contentRaw}

【YÊU CẦU】
1. Tiêu đề: Dịch sinh động, hấp dẫn, phù hợp nội dung
2. Nội dung: 
   - Dịch tự nhiên, mượt mà
   - Giữ nguyên cấu trúc câu văn
   - Tuân thủ strictly glossary
   - Duy trì tono và cảm xúc của bản gốc
3. Trả về JSON đúng format (không markdown, không backticks)`;
        
        const res = await retryWithBackoff(() => model.generateContent({
            contents: [{ role: "user", parts: [{ text: prompt }] }]
        }));

        try {
            const cleaned = cleanJson(res.response.text() || "{}");
            const parsed = JSON.parse(cleaned);
            return {
                title: parsed.title || chapter.titleOriginal,
                content: parsed.content || ""
            };
        } catch (parseError) {
            console.error("JSON parse error:", parseError);
            // Fallback: return original title and full response as content
            const text = res.response.text() || "";
            return { 
                title: chapter.titleOriginal, 
                content: text 
            };
        }
    } catch (e: any) {
        console.error("Chapter translation error:", e.message);
        throw e;
    }
};

export const generateSpeech = async (text: string, voiceName: string = 'Zephyr'): Promise<ArrayBuffer | null> => {
  const ai = new GoogleGenerativeAI(process.env.API_KEY || "");
  const model = ai.getGenerativeModel({ model: "gemini-2.0-flash" });
  try {
    const response = await model.generateContent({
      contents: [{ role: "user", parts: [{ text }] }]
    });
    // Note: This API structure doesn't support audio response modalities in the same way
    // You may need to use a different approach or service for TTS
    return null;
  } catch { return null; }
};

/**
 * Hàm dịch nhiều đoạn văn bản cùng lúc
 */
export const translateBatch = async (texts: string[], glossary: GlossaryTerm[] = []): Promise<string[]> => {
  const results: string[] = [];
  for (const text of texts) {
    try {
      const translated = await translateText(text, 'Vietnamese', glossary);
      results.push(translated);
    } catch (e: any) {
      console.error("Batch translation error:", e.message);
      results.push(text); // Fallback to original
    }
    // Add delay to avoid rate limiting
    await delay(1000);
  }
  return results;
};

/**
 * Kiểm tra nhất quán thuật ngữ trong bản dịch
 */
export const checkTermConsistency = async (translations: string[], glossary: GlossaryTerm[]): Promise<{
  term: string;
  usages: string[];
  consistency: number;
}[]> => {
  const apiKey = getApiKey();
  if (!apiKey) {
    console.warn("API key not configured");
    return [];
  }
  
  try {
    const ai = new GoogleGenerativeAI(apiKey);
    const model = ai.getGenerativeModel({ model: 'gemini-2.0-flash' });
    
    const glossaryJson = JSON.stringify(glossary.reduce((acc, curr) => ({ ...acc, [curr.term]: curr.definition }), {}));
    
    const prompt = `Phân tích nhất quán dịch các thuật ngữ trong danh sách bản dịch:

【GLOSSARY】
${glossaryJson}

【BẢN DỊCH】
${translations.join('\n---\n')}

Kiểm tra:
1. Mỗi thuật ngữ được dịch nhất quán hay có biến thể?
2. Liệt kê tất cả cách dịch khác nhau cho mỗi thuật ngữ
3. Đánh giá mức độ nhất quán (0-100%)

Trả về JSON: [{"term": "...", "usages": ["...", "..."], "consistency": 95}]`;

    const res = await model.generateContent({
      contents: [{ role: "user", parts: [{ text: prompt }] }]
    });
    const cleaned = cleanJson(res.response.text() || "[]");
    return JSON.parse(cleaned);
  } catch (e: any) {
    console.error("Consistency check error:", e.message);
    return [];
  }
};

const retryWithBackoff = async (op: () => Promise<any>, r = 3, d = 2000): Promise<any> => {
  let curr = d;
  for (let i = 0; i < r; i++) {
    try { return await op(); } catch (e: any) {
      if (e?.status === 429) { await delay(curr); curr *= 2; } else throw e;
    }
  }
  throw new Error("Retry failed");
};
