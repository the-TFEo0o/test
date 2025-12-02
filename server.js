import WebSocket, { WebSocketServer } from "ws";
import express from "express";
import { Realtime } from "openai/realtime";

const app = express();

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Twilio -> TwiML to start streaming
app.post("/twiml", (req, res) => {
  res.type("text/xml");
  res.send(`
    <Response>
      <Say voice="alice">Bonjour, un agent va prendre votre commande.</Say>
      <Connect>
        <Stream url="wss://${process.env.DOMAIN}/stream" />
      </Connect>
    </Response>
  `);
});

// Websocket server for Twilio audio stream
const wss = new WebSocketServer({ noServer: true });

wss.on("connection", (twilioWS) => {
  console.log("📞 Appel connecté");

  const openai = new Realtime({
    apiKey: process.env.OPENAI_API_KEY,
    model: "gpt-4o-realtime-preview",
    instructions: `
      Tu es un agent vocal pour restaurant.
      Ton rôle est de prendre les commandes.
      Pose des questions, clarifie, reformule.
      Reformule la commande complète avant validation.
      Aucune discussion hors sujet.
      Quand la commande est terminée, dis : "Très bien, je finalise votre commande."
      Ensuite génère un résumé clair et structuré.
    `,
  });

  const ai = openai.connect();

  // Receive audio from Twilio -> send to AI
  twilioWS.on("message", (msg) => {
    ai.send({
      type: "input_audio_buffer.append",
      audio: msg,
    });
  });

  // Return AI audio to Twilio
  ai.on("response.audio.delta", (audio) => {
    twilioWS.send(audio.delta);
  });

  // Final order after conversation
  ai.on("response.completed", (output) => {
    const commande = output.output_text;
    console.log("Commande:", commande);

    fetch("https://ton-n8n.com/webhook/nouvelle-commande", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commande }),
    });
  });
});

// HTTP → Websocket upgrade
const server = app.listen(8080, () =>
  console.log("🚀 Serveur lancé sur port 8080")
);

server.on("upgrade", (req, socket, head) => {
  if (req.url === "/stream") {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  }
});
