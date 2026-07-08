import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const PORT = 3000;

// Increase JSON body limit to handle base64 images
app.use(express.json({ limit: "20mb" }));

// Initialize Gemini client on the server with User-Agent telemetry header
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// API endpoint for food scan analysis
app.post("/api/gemini/food-scan", async (req, res) => {
  try {
    const { image, text, language = "sl" } = req.body;

    if (!image && !text) {
      return res.status(400).json({ error: "Missing image or text prompt." });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ 
        error: "GEMINI_API_KEY is not configured. Please add it to your secrets." 
      });
    }

    let contents: any[] = [];
    let promptText = "";

    if (language === "sl") {
      promptText = "Analiziraj to sliko hrane ali besedilo hrane in oceni hranilne vrednosti (kalorije, beljakovine, ogljikovi hidrati, maščobe) za eno tipično porcijo. Vrni rezultate v slovenščini. Če gre za besedilo, oceni točno to hrano.";
    } else {
      promptText = "Analyze this food image or text and estimate the nutritional values (calories in kcal, protein in grams, carbs in grams, fat in grams) for a typical single serving. Return results in English. If text is provided, analyze that specific food.";
    }

    if (image) {
      // Clean up base64 prefix
      let base64Data = image;
      let mimeType = "image/jpeg";
      
      const match = image.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
      if (match) {
        mimeType = match[1];
        base64Data = match[2];
      }

      contents.push({
        inlineData: {
          mimeType,
          data: base64Data
        }
      });
    }

    if (text) {
      contents.push({
        text: `Hrana za analizo: "${text}"`
      });
    }

    contents.push({
      text: promptText
    });

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: contents,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name: { 
              type: Type.STRING,
              description: "Slovene name of the food item if language is 'sl', English otherwise." 
            },
            calories: { 
              type: Type.INTEGER, 
              description: "Estimated total calories in kcal." 
            },
            protein: { 
              type: Type.INTEGER, 
              description: "Estimated protein content in grams." 
            },
            carbs: { 
              type: Type.INTEGER, 
              description: "Estimated carbohydrates in grams." 
            },
            fat: { 
              type: Type.INTEGER, 
              description: "Estimated fats content in grams." 
            },
            confidence: { 
              type: Type.INTEGER, 
              description: "Confidence rating of the estimate from 10 to 100." 
            },
            description: { 
              type: Type.STRING, 
              description: "Brief summary in Slovene if language is 'sl', English otherwise. E.g. 'Ocenjena porcija: 200g'." 
            }
          },
          required: ["name", "calories", "protein", "carbs", "fat", "confidence", "description"]
        }
      }
    });

    const responseText = response.text;
    if (!responseText) {
      throw new Error("No response text returned from Gemini API");
    }

    const scanResult = JSON.parse(responseText.trim());
    res.json(scanResult);

  } catch (error: any) {
    console.error("Food scanning API error:", error);
    res.status(500).json({ 
      error: error.message || "Prišlo je do napake pri analizi hrane z AI." 
    });
  }
});

// API endpoint for AI assistant chat
app.post("/api/gemini/chat", async (req, res) => {
  try {
    const { messages, language = "sl", profile } = req.body;

    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: "Missing or invalid messages." });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ 
        error: "GEMINI_API_KEY is not configured. Please add it to your secrets." 
      });
    }

    // Prepare system instructions with user profile details
    let profileContext = "";
    if (profile) {
      profileContext = `
Uporabnik ima naslednji fitnes profil:
- Ime: ${profile.name || "Uporabnik"}
- Nivo: ${profile.level || 1} (Skupni XP: ${profile.xp || 0})
- Niz aktivnosti (streak): ${profile.streak || 0} zaporednih aktivnih dni
- Teža: ${profile.weightKg ? profile.weightKg + " kg" : "ni zabeležena"}
- Višina: ${profile.heightCm ? profile.heightCm + " cm" : "ni zabeležena"}
- BMI: ${profile.bmiValue ? profile.bmiValue.toFixed(1) : "ni izračunan"}
- Odstotek telesne maščobe: ${profile.bodyFatPercent ? profile.bodyFatPercent.toFixed(1) + "%" : "ni izračunan"}
- Število opravljenih treningov: ${profile.workoutsCount || 0}
- Dnevni cilj vode: ${profile.dailyWaterGoalMl ? profile.dailyWaterGoalMl + " ml" : "ni nastavljen"}
- Dnevni cilj kalorij: ${profile.dailyCalorieGoal ? profile.dailyCalorieGoal + " kcal" : "ni nastavljen"}
- Dnevni cilj beljakovin: ${profile.dailyProteinGoal ? profile.dailyProteinGoal + " g" : "ni nastavljen"}
- Dnevni cilj ogljikovih hidratov: ${profile.dailyCarbsGoal ? profile.dailyCarbsGoal + " g" : "ni nastavljen"}
- Dnevni cilj maščob: ${profile.dailyFatGoal ? profile.dailyFatGoal + " g" : "ni nastavljen"}
`;
    }

    let systemInstruction = "";
    if (language === "sl") {
      systemInstruction = `Si prijazen, strokoven in izkušen AI fitnes asistent ter osebni trener z imenom "PeakUp AI Coach".
Tvoja naloga je pomagati uporabniku pri fitnesu, prehrani, vadbenih načrtih, regeneraciji, spanju in splošnem zdravem življenjskem slogu.
Bodi spodbuden, motivacijski in gamer-friendly (aplikacija namreč uporablja elemente igrifikacije, kot so nivoji, XP in nizi zaporednih aktivnih dni).
${profileContext}
Odgovarjaj izključno v slovenščini, bodi kratek, jedrnat in strukturiran (uporabi alineje za lažje branje). Ponudi praktične, varne in znanstveno podprte nasvete za vadbo ali jedilnike, prilagojene uporabnikovemu profilu.
Če uporabnik sprašuje kaj izven fitnesa, prehrane ali zdravja, ga vljudno opomni, da si PeakUp fitnes trener, in ga usmeri nazaj na te teme.`;
    } else {
      systemInstruction = `You are a friendly, professional, and experienced AI fitness assistant and personal trainer named "PeakUp AI Coach".
Your task is to help the user with fitness, nutrition, workout plans, recovery, sleep, and general healthy lifestyle.
Be encouraging, motivational, and gamification-friendly (the app uses gamified elements like levels, XP, and active streaks).
${profileContext}
Respond exclusively in English, be brief, concise, and structured (use bullet points for easy reading). Provide practical, safe, and science-backed workout and nutrition advice tailored to the user's profile.
If the user asks something outside of fitness, nutrition, or health, politely remind them that you are a PeakUp fitness coach and guide them back to these topics.`;
    }

    // Format messages for @google/genai SDK
    const contents = messages.map((m: any) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }]
    }));

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: contents,
      config: {
        systemInstruction: systemInstruction,
        temperature: 0.7,
      }
    });

    const reply = response.text || (language === "sl" ? "Oprostite, nisem mogel generirati odgovora." : "Sorry, I could not generate a response.");
    res.json({ reply });

  } catch (error: any) {
    console.error("AI Assistant Chat API error:", error);
    res.status(500).json({ 
      error: error.message || "Prišlo je do napake v AI klepetu." 
    });
  }
});

// API endpoint for AI body fat percentage estimation
app.post("/api/gemini/bodyfat-scan", async (req, res) => {
  try {
    const { image, gender = "male", language = "sl" } = req.body;

    if (!image) {
      return res.status(400).json({ error: "Missing image for analysis." });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ 
        error: "GEMINI_API_KEY is not configured. Please add it to your secrets." 
      });
    }

    // Clean up base64 prefix
    let base64Data = image;
    let mimeType = "image/jpeg";
    
    const match = image.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
    if (match) {
      mimeType = match[1];
      base64Data = match[2];
    }

    let promptText = "";
    if (language === "sl") {
      promptText = `Analiziraj to sliko telesne zgradbe osebe (${gender === "male" ? "moški" : "ženska"}) in oceni njen odstotek telesne maščobe (Body Fat Percentage).
Uporabi standardne vizualne standarde za primerjavo telesne maščobe:
- Za moške:
  * 8%: Izjemno nizek delež, izrazite trebušne mišice in žilavost, mišična vlakna so jasno vidna.
  * 10%: Zelo nizek delež, jasne trebušne mišice, opazna ločitev mišic na ramenih in rokah.
  * 15%: Atletska/fitnes postava, trebušne mišice so vidne pod dobro svetlobo, nekaj mehkobe na spodnjem delu trebuha.
  * 20%: Zmeren delež, mehka definicija trebuha, blage "ljubezenske ročke" (love handles).
  * 25%: Mehkejša postava, trebušne mišice so pokrite, zmerna mehkoba trebuha, širši pas.
  * 30%: Večji delež maščobe okoli pasu in trebuha, zaobljen videz.
  * 35%: Izrazito zaobljen trebuh/prsno področje.
  * 40%+: Ekstremna mehkoba, velik obseg pasu in opazen viseč trebuh.

- Za ženske:
  * 14%: Izjemno nizek delež, vidne trebušne mišice, visoka definicija.
  * 18%: Zelo fit postava, opazne linije trebuha, vitek pas in boki.
  * 22%: Fitnes/zdrav delež, raven trebuh, mehke naravne krivulje.
  * 26%: Povprečen zdrav delež, rahla mehkoba okoli bokov in spodnjega trebuha.
  * 30%: Mehkoba na spodnjem delu trebuha, stegen in bokov.
  * 35%: Zaobljena postava, mehki robovi okoli bokov in pasu.
  * 40%+: Izrazita zaobljenost in dodatno maščobno tkivo na trupu in okončinah.

Natančno oceni odstotek telesne maščobe glede na vidne telesne znake. V odgovoru podaj ocenjeni odstotek, stopnjo zanesljivosti (10-100) in strokovno, spodbudno obrazložitev v slovenščini, ki pojasnjuje, kateri vizualni znaki so te vodili do te ocene (npr. vidnost trebušnih mišic, definicija ramen, mehkoba na pasu). Bodi izjemno profesionalen in spoštljiv.`;
    } else {
      promptText = `Analyze this body composition photo of a ${gender} and estimate their body fat percentage (Body Fat %).
Use standard visual comparisons for body fat percentages:
- For males:
  * 8%: Extremely lean, shredded abs, high vascularity, visible muscle striations.
  * 10%: Very lean, clear abdominal definition, separation in shoulders/arms.
  * 15%: Athletic/fitness level, abs visible in good lighting, slight softness on lower abs.
  * 20%: Moderate, soft abdominal area, slight love handles, no prominent vascularity.
  * 25%: Soft, abs covered, moderate belly softness, wider waistline.
  * 30%: Significant fat on waist/belly, rounded look.
  * 35%: Very rounded chest and abdomen.
  * 40%+: Extreme softness, prominent abdominal overhang.

- For females:
  * 14%: Extremely lean, visible abs, high definition.
  * 18%: Very fit, clear lines of the abdomen, lean waist and hips.
  * 22%: Fit/healthy level, flat stomach, soft natural curves.
  * 26%: Average healthy level, slight softness around hips and lower abdomen.
  * 30%: Softness on lower belly, thighs, and hips.
  * 35%: Rounded appearance, soft contours around hips and waist.
  * 40%+: Prominent roundness, substantial fat tissue across torso and limbs.

Carefully estimate the percentage. In your response, provide the estimated percentage, confidence rating (10-100), and a professional, encouraging analysis in English explaining which visual cues led you to this estimate (e.g., visible abdominal lining, muscle separation, softness on hips). Be extremely professional, supportive, and respectful.`;
    }

    const contents = [
      {
        inlineData: {
          mimeType,
          data: base64Data
        }
      },
      {
        text: promptText
      }
    ];

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: contents,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            bodyFatPercent: { 
              type: Type.NUMBER, 
              description: "The estimated body fat percentage as a float or integer, e.g. 14.5 or 22.0" 
            },
            confidence: { 
              type: Type.INTEGER, 
              description: "Confidence rating of the estimate from 10 to 100." 
            },
            analysis: { 
              type: Type.STRING, 
              description: "A professional, respectful, and motivating analysis/justification in Slovene if language is 'sl', English otherwise." 
            }
          },
          required: ["bodyFatPercent", "confidence", "analysis"]
        }
      }
    });

    const responseText = response.text;
    if (!responseText) {
      throw new Error("No response text returned from Gemini API");
    }

    const scanResult = JSON.parse(responseText.trim());
    res.json(scanResult);

  } catch (error: any) {
    console.error("Body Fat scanning API error:", error);
    res.status(500).json({ 
      error: error.message || "Prišlo je do napake pri AI analizi telesne maščobe." 
    });
  }
});

// Start Server with Vite Middleware
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
});
