import express from 'express';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 4000;

// Initialize Supabase client
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing Supabase configuration. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) in .env.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..'), { index: false }));
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'index (4).html'));
});

const rowToTransaction = (row) => ({
  ...row,
  recurring: Boolean(row.recurring),
});

const getUserId = (req) => req.query.userId || req.body.userId || req.body?.user?.id;

app.get('/api/ping', (req, res) => res.json({ status: 'ok' }));

app.get('/api/auth/signin', async (req, res) => {
  const { email, pass } = req.query;
  if (!email || !pass) return res.status(400).json({ error: 'Missing email or password' });

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email,
      password: pass,
    });

    if (error) return res.status(401).json({ error: error.message });

    res.json({
      id: data.user.id,
      name: data.user.user_metadata?.name || data.user.email,
      email: data.user.email,
      access_token: data.session.access_token
    });
  } catch (error) {
    res.status(500).json({ error: 'Authentication failed' });
  }
});

app.post('/api/auth/signup', async (req, res) => {
  const { name, email, pass } = req.body;
  if (!name || !email || !pass) return res.status(400).json({ error: 'Missing name, email, or password' });

  try {
    const { data, error } = await supabase.auth.signUp({
      email: email,
      password: pass,
      options: {
        data: {
          name: name
        }
      }
    });

    if (error) return res.status(400).json({ error: error.message });

    res.status(201).json({
      id: data.user.id,
      name: data.user.user_metadata?.name || name,
      email: data.user.email
    });
  } catch (error) {
    res.status(500).json({ error: 'Registration failed' });
  }
});

const normalizeTransaction = (row) => ({
  ...row,
  id: row.id.toString(),
  userId: row.user_id,
  amount: row.amount !== null ? Number(row.amount) : 0,
  recurring: Boolean(row.recurring),
  note: row.note || '',
});

app.get('/api/transactions', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.json([]);

  try {
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('date', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });

    const transactions = data.map(normalizeTransaction);

    res.json(transactions);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch transactions' });
  }
});

app.post('/api/transactions', async (req, res) => {
  const transaction = req.body;
  if (!transaction || !transaction.userId || !transaction.title || transaction.amount === undefined || !transaction.category || !transaction.date) {
    return res.status(400).json({ error: 'Missing transaction fields' });
  }

  try {
    const record = {
      user_id: transaction.userId,
      type: transaction.type || 'expense',
      title: transaction.title,
      category: transaction.category,
      amount: transaction.amount,
      date: transaction.date,
      note: transaction.note || '',
      recurring: Boolean(transaction.recurring),
    };

    const { data, error } = await supabase
      .from('transactions')
      .insert(record)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    res.status(201).json(normalizeTransaction(data));
  } catch (error) {
    res.status(500).json({ error: 'Failed to create transaction' });
  }
});

app.put('/api/transactions/:id', async (req, res) => {
  const id = req.params.id;
  const update = req.body;
  const userId = update.userId || getUserId(req);

  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  try {
    const { data, error } = await supabase
      .from('transactions')
      .update({
        type: update.type,
        title: update.title,
        category: update.category,
        amount: update.amount,
        date: update.date,
        note: update.note,
        recurring: Boolean(update.recurring),
      })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    res.json(normalizeTransaction(data));
  } catch (error) {
    res.status(500).json({ error: 'Failed to update transaction' });
  }
});

app.delete('/api/transactions/:id', async (req, res) => {
  const id = req.params.id;
  const userId = getUserId(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  try {
    const { error } = await supabase
      .from('transactions')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) return res.status(500).json({ error: error.message });

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
});

app.get('/api/budgets', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.json([]);

  try {
    const { data, error } = await supabase
      .from('budgets')
      .select('*')
      .eq('user_id', userId);

    if (error) return res.status(500).json({ error: error.message });

    const budgets = data.map(row => ({
      ...row,
      id: row.id.toString(),
      userId: row.user_id,
      amount: row.amount !== null ? Number(row.amount) : 0,
      spent: row.spent !== null ? Number(row.spent) : 0,
    }));

    res.json(budgets);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch budgets' });
  }
});

app.put('/api/budgets', async (req, res) => {
  const userId = req.query.userId || req.body.userId;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  try {
    // First delete existing budgets for this user
    await supabase
      .from('budgets')
      .delete()
      .eq('user_id', userId);

    // Then insert new budgets
    const budgetsToInsert = (req.body || []).map((item) => ({
      user_id: userId,
      category: item.category,
      amount: item.amount,
      spent: item.spent || 0,
    }));

    if (budgetsToInsert.length > 0) {
      const { error } = await supabase
        .from('budgets')
        .insert(budgetsToInsert);

      if (error) return res.status(500).json({ error: error.message });
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update budgets' });
  }
});

app.get('/api/goals', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.json([]);

  try {
    const { data, error } = await supabase
      .from('goals')
      .select('*')
      .eq('user_id', userId);

    if (error) return res.status(500).json({ error: error.message });

    const goals = data.map(row => ({
      ...row,
      id: row.id.toString(),
      userId: row.user_id,
      target: row.target !== null ? Number(row.target) : 0,
      saved: row.saved !== null ? Number(row.saved) : 0,
    }));

    res.json(goals);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch goals' });
  }
});

app.post('/api/goals', async (req, res) => {
  const goal = req.body;
  if (!goal || !goal.userId || !goal.name || goal.target === undefined || !goal.deadline) {
    return res.status(400).json({ error: 'Missing goal fields' });
  }

  try {
    const record = {
      user_id: goal.userId,
      name: goal.name,
      target: goal.target,
      saved: goal.saved || 0,
      deadline: goal.deadline,
    };

    const { data, error } = await supabase
      .from('goals')
      .insert(record)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    res.status(201).json({
      ...data,
      id: data.id.toString(),
      userId: data.user_id,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to create goal' });
  }
});

app.put('/api/goals/:id', async (req, res) => {
  const id = req.params.id;
  const update = req.body;
  const userId = update.userId || getUserId(req);

  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  try {
    const { data, error } = await supabase
      .from('goals')
      .update({
        name: update.name,
        target: update.target,
        saved: update.saved,
        deadline: update.deadline,
      })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();

    if (error) return res.status(500).json({ error: error.message });

    res.json({
      ...data,
      id: data.id.toString(),
      userId: data.user_id,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update goal' });
  }
});

app.delete('/api/goals/:id', async (req, res) => {
  const id = req.params.id;
  const userId = getUserId(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  try {
    const { error } = await supabase
      .from('goals')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) return res.status(500).json({ error: error.message });

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete goal' });
  }
});

app.listen(PORT, () => {
  console.log(`Spendwise backend running on http://localhost:${PORT}`);
});
