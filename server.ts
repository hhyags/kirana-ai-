import express from "express";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "50mb" }));

// Refactored to lazily initialize GoogleGenAI SDK to prevent startup crashes when GEMINI_API_KEY is not defined.
let aiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  if (!aiClient) {
    const geminiApiKey = process.env.GEMINI_API_KEY || "";
    if (!geminiApiKey.trim()) {
      throw new Error("GEMINI_API_KEY is missing. Please add your GEMINI_API_KEY under the Environment Variables section in the AI Studio Settings menu.");
    }
    aiClient = new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiClient;
}

// Helper to reliably extract and parse JSON from the AI response
function extractJson(rawText: string) {
  let text = rawText.trim();
  
  // Extract JSON from markdown blocks if they exist
  if (text.includes("```")) {
    const lines = text.split("\n");
    const jsonLines: string[] = [];
    let inBlock = false;
    for (const line of lines) {
      if (line.trim().startsWith("```")) {
        inBlock = !inBlock;
        continue;
      }
      if (inBlock) {
        jsonLines.push(line);
      }
    }
    if (jsonLines.length > 0) {
      text = jsonLines.join("\n").trim();
    }
  }
  
  // Fallback to find anything within matching outer curly braces
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    text = text.substring(firstBrace, lastBrace + 1);
  }
  
  // Clean up potential bad control characters (e.g. unescaped raw newlines in strings)
  try {
    return JSON.parse(text);
  } catch (err: any) {
    try {
      // Replace raw newlines trailing after string keys / inside quotes
      const cleaned = text
        .replace(/:\s*"([^"]*)"/g, (match, p1) => {
          const escapedContent = p1.replace(/\r?\n/g, '\\n');
          return `: "${escapedContent}"`;
        })
        .replace(/,\s*([\]}])/g, '$1'); // Also clean trailing commas
      return JSON.parse(cleaned);
    } catch {
      throw err;
    }
  }
}

// Direct call to Gemini API using GoogleGenAI
async function callGemini(prompt: string, schema?: any): Promise<any> {
  const ai = getAiClient();

  // Set up model generation config as defined in the gemini-api skill
  const response = await ai.models.generateContent({
    model: "gemini-3.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: schema,
      temperature: 0.1,  // Low temperature secures strict compliance with JSON schema format
    }
  });

  const rawText = response.text || "";
  try {
    return extractJson(rawText);
  } catch (err: any) {
    console.error("Gemini raw text extraction failed. Parse error:", err.message, "Raw text output was:", rawText);
    throw new Error(`Unable to parse structured JSON report from Gemini API: ${err.message}. Please try again.`);
  }
}

// Schemas for structured Gemini response
const forecastSchema = {
  type: Type.OBJECT,
  properties: {
    forecasts: {
      type: Type.ARRAY,
      description: "List of top endangered product demand forecasts",
      items: {
        type: Type.OBJECT,
        properties: {
          productName: { type: Type.STRING },
          currentStock: { type: Type.INTEGER },
          daysUntilStockOut: { type: Type.INTEGER },
          reorderQty: { type: Type.INTEGER },
          urgency: { type: Type.STRING },
          reason: { type: Type.STRING }
        },
        required: ["productName", "currentStock", "daysUntilStockOut", "reorderQty", "urgency", "reason"]
      }
    }
  },
  required: ["forecasts"]
};

const expirySchema = {
  type: Type.OBJECT,
  properties: {
    expiryRisks: {
      type: Type.ARRAY,
      description: "List of products that will expire soon",
      items: {
        type: Type.OBJECT,
        properties: {
          productName: { type: Type.STRING },
          expiryDate: { type: Type.STRING },
          daysLeft: { type: Type.INTEGER },
          currentStock: { type: Type.INTEGER },
          recommendedAction: { type: Type.STRING },
          suggestedDiscount: { type: Type.STRING },
          priority: { type: Type.STRING }
        },
        required: ["productName", "expiryDate", "daysLeft", "currentStock", "recommendedAction", "suggestedDiscount", "priority"]
      }
    }
  },
  required: ["expiryRisks"]
};

const slowStockSchema = {
  type: Type.OBJECT,
  properties: {
    slowStock: {
      type: Type.ARRAY,
      description: "List of slow moving or dead stock items",
      items: {
        type: Type.OBJECT,
        properties: {
          productName: { type: Type.STRING },
          label: { type: Type.STRING },
          salesLast30Days: { type: Type.INTEGER },
          currentStock: { type: Type.INTEGER },
          capitalLocked: { type: Type.NUMBER },
          suggestedAction: { type: Type.STRING }
        },
        required: ["productName", "label", "salesLast30Days", "currentStock", "capitalLocked", "suggestedAction"]
      }
    }
  },
  required: ["slowStock"]
};

const healthSchema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING, description: "Structured narrative summarizing overall kirana store health" },
    prioritizedAction: { type: Type.STRING, description: "A highly actionable recommendation for the merchant within 15 words" }
  },
  required: ["summary", "prioritizedAction"]
};

// Server-Side Gemini Endpoints
app.post("/api/insights/forecast", async (req, res) => {
  try {
    const { products, transactions, todayDate } = req.body;

    const prompt = `You are a retail inventory AI for an Indian Kirana store called "Uma Maheshwara Kirana & General Stores".

Here is the current stock data:
${JSON.stringify(products, null, 2)}

Here is the last 30 days of transaction data (outward sales):
${JSON.stringify(transactions, null, 2)}

Today's date: ${todayDate}

Task: Analyze sales velocity for each product. Identify the top 10 products most likely to run out in the next 7 days. For each product provide:
1. Product name
2. Current stock
3. Estimated days until stock-out (based on average daily sales/velocity)
4. Recommended reorder quantity
5. Urgency level: HIGH / MEDIUM / LOW
6. Reason for prognosis (specifically mention if sales velocity is high or if stock is below minimum level)

Respond in the exact JSON format specified in the schema.`;

    const result = await callGemini(prompt, forecastSchema);
    res.json(result);
  } catch (error) {
    console.error("Gemini Forecast Error:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "AI service temporarily unavailable. Please try again." });
  }
});

app.post("/api/insights/expiry", async (req, res) => {
  try {
    const { products, todayDate } = req.body;

    const prompt = `You are a retail inventory AI for an Indian Kirana store.

Here are products with expiry dates:
${JSON.stringify(products, null, 2)}

Today's date: ${todayDate}

Task: For each expiring product, recommend the best action to minimize loss. Consider:
- Products expiring in < 7 days: urgent clearance needed
- Products expiring in 7-30 days: discounting or return to supplier
- Products expiring in 30-60 days: monitor closely

Respond in the exact JSON format specified in the schema.`;

    const result = await callGemini(prompt, expirySchema);
    res.json(result);
  } catch (error) {
    console.error("Gemini Expiry Error:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "AI service temporarily unavailable. Please try again." });
  }
});

app.post("/api/insights/slow-stock", async (req, res) => {
  try {
    const { products, sales30Days } = req.body;

    const prompt = `You are a retail inventory AI for an Indian Kirana store.

Here is the current stock data and their total sold sales in the last 30 days:
Products: ${JSON.stringify(products, null, 2)}
Sales (Outward quantities in 30 days): ${JSON.stringify(sales30Days, null, 2)}

Task: Identify slow-moving products (sold < 20% of current stock in 30 days) and dead stock (zero sales in last 30 days). For each:
1. Label as "DEAD" or "SLOW"
2. Estimated capital locked (currentStock × purchasePrice)
3. Suggested action (discount, bundle offer, return to supplier, discontinue)

Respond in the exact JSON format specified in the schema.`;

    const result = await callGemini(prompt, slowStockSchema);
    res.json(result);
  } catch (error) {
    console.error("Gemini Slow Stock Error:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "AI service temporarily unavailable. Please try again." });
  }
});

app.post("/api/insights/health-summary", async (req, res) => {
  try {
    const { summaryData } = req.body;

    const prompt = `You are a business analyst AI for an Indian Kirana retail store.

Store data summary:
- Total products: ${summaryData.totalProducts}
- Total stock value: ₹${summaryData.totalStockValue}
- Low stock items: ${summaryData.lowStockItems}
- Items expiring in 30 days: ${summaryData.itemsExpiring30Days}
- Total sales value last 7 days: ₹${summaryData.sales7Days}
- Total sales value last 30 days: ₹${summaryData.sales30Days}
- Top selling category: ${summaryData.topCategory}
- Slow/dead stock items: ${summaryData.slowDeadCount}
- Total capital in slow stock: ₹${summaryData.slowCapital}

Task: Write a brief business health report (5-7 sentences) in simple, engaging English suitable for a small Indian Kirana store owner. Highlight the most important action they should take this week. Be specific, practical, and encouraging. End with one prioritized action item.

Respond in the exact JSON format specified in the schema.`;

    const result = await callGemini(prompt, healthSchema);
    res.json(result);
  } catch (error) {
    console.error("Gemini Health Error:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "AI service temporarily unavailable. Please try again." });
  }
});

// Configure Vite middleware or Static files serving
async function setupServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Kirana Store AI Server is running on port ${PORT}`);
  });
}

setupServer();
