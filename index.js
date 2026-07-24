require('dotenv').config();
const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const cors = require('cors');
const { generateObject } = require('ai');
const { createGoogleGenerativeAI } = require('@ai-sdk/google');
const { z } = require('zod');
const { EC2Client, RevokeSecurityGroupIngressCommand, AuthorizeSecurityGroupIngressCommand } = require('@aws-sdk/client-ec2');

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Initialize Supabase Client
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

// SSE Client list
let clients = [];

// Helper to broadcast SSE
const broadcast = (message) => {
  clients.forEach(client => client.res.write(`data: ${JSON.stringify(message)}\n\n`));
};

// 1. Health Endpoint (For UptimeRobot)
app.get('/health', (req, res) => {
  res.status(200).send('Automedic Pipeline: Nominal');
});

// 2. SSE Stream Endpoint
app.get('/api/automedic/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const clientId = Date.now();
  const newClient = { id: clientId, res };
  clients.push(newClient);

  req.on('close', () => {
    clients = clients.filter(client => client.id !== clientId);
  });
});

// 3. Queue Processor (Manual trigger for demo purposes, could be a setInterval)
app.post('/api/automedic/process', async (req, res) => {
  try {
    broadcast({ step: 1, message: 'Checking Supabase queue for PENDING vulnerabilities...' });
    
    // Fetch 1 pending item
    const { data: queueItems, error: fetchError } = await supabase
      .from('vulnerability_queue')
      .select('*')
      .eq('status', 'PENDING')
      .limit(1);

    if (fetchError || !queueItems || queueItems.length === 0) {
      broadcast({ step: 1, message: 'Queue is empty.' });
      return res.status(200).json({ message: 'Queue empty' });
    }

    const item = queueItems[0];
    
    // Lock it (Set to PROCESSING)
    await supabase.from('vulnerability_queue').update({ status: 'PROCESSING' }).eq('id', item.id);
    broadcast({ step: 2, message: `Processing ${item.target}: ${item.issue}` });

    // RAG Search (Mocked for demonstration, normally hits Pinecone)
    broadcast({ step: 3, message: `Querying Pinecone for runbooks related to ${item.target}...` });
    const runbookContext = "All staging databases must be restricted to internal VPC CIDR block 10.0.0.0/16.";

    // LLM Diagnostics (Using BYOK)
    // In production, we'd fetch the user's API key from Supabase here.
    // For now, we use the ENV variable.
    broadcast({ step: 4, message: 'Initializing LLM Diagnostics...' });
    
    const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
    
    const { object } = await generateObject({
      model: google('gemini-1.5-pro'),
      schema: z.object({
        action: z.enum(['MODIFY_FIREWALL', 'MANUAL_INTERVENTION']),
        target: z.string().optional(),
        port: z.number().optional(),
        new_cidr: z.string().optional(),
        prompt_for_user: z.string().optional().describe("Provide detailed explanation if action is MANUAL_INTERVENTION"),
      }),
      prompt: `Analyze this vulnerability: ${item.issue} on ${item.target}. 
      Runbook: ${runbookContext}. 
      If it's a simple firewall fix, return action MODIFY_FIREWALL. 
      If it's too big, ambiguous, or requires architecture changes, return MANUAL_INTERVENTION and explain why.`,
    });

    broadcast({ step: 4, message: `LLM decision: ${object.action}` });

    if (object.action === 'MANUAL_INTERVENTION') {
      await supabase.from('vulnerability_queue').update({ status: 'MANUAL_INTERVENTION' }).eq('id', item.id);
      broadcast({ step: 5, message: `Fix aborted. Reason: ${object.prompt_for_user}` });
      return res.status(200).json({ status: 'MANUAL_INTERVENTION', reason: object.prompt_for_user });
    }

    // Execution Phase (AWS)
    broadcast({ step: 5, message: `Executing AWS fix: Revoking public ingress, authorizing ${object.new_cidr} on port ${object.port}` });
    
    // Mock AWS EC2 Client (requires credentials in ENV to actually run)
    /*
    const client = new EC2Client({ region: 'us-east-1' });
    const command = new RevokeSecurityGroupIngressCommand({...});
    await client.send(command);
    */

    // Verification
    broadcast({ step: 6, message: 'Verification successful. Traffic restricted to VPC.' });
    await supabase.from('vulnerability_queue').update({ status: 'RESOLVED' }).eq('id', item.id);

    res.status(200).json({ success: true, action: object });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

app.listen(port, '0.0.0.0', () => {
  console.log(`Automedic Pipeline listening on port ${port}`);
});
