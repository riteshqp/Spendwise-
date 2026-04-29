import express from 'express';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 4000;

// Initialize Supabase client
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || (!supabaseAnonKey && !supabaseServiceRoleKey)) {
  console.error('Missing Supabase configuration. Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) in .env.');
  process.exit(1);
}

const authClient = createClient(supabaseUrl, supabaseAnonKey || supabaseServiceRoleKey);
const dbClient = supabaseServiceRoleKey ? createClient(supabaseUrl, supabaseServiceRoleKey) : null;
const localDataPath = path.join(__dirname, 'data.json');

const readLocalData = () => JSON.parse(readFileSync(localDataPath, 'utf8'));
const writeLocalData = (data) => {
  writeFileSync(localDataPath, JSON.stringify(data, null, 2));
};

const isMissingTableError = (error) => {
  const message = error?.message || '';
  return error?.code === '42P01' || /could not find the table|relation .* does not exist/i.test(message);
};

const normalizeTransaction = (row) => ({
  ...row,
  id: row.id.toString(),
  userId: row.user_id ?? row.userId,
  amount: row.amount !== null ? Number(row.amount) : 0,
  recurring: Boolean(row.recurring),
  note: row.note || '',
});

const normalizeBudget = (row) => ({
  ...row,
  id: row.id.toString(),
  userId: row.user_id ?? row.userId,
  amount: row.amount !== null ? Number(row.amount) : 0,
  spent: row.spent !== null ? Number(row.spent) : 0,
});

const normalizeGoal = (row) => ({
  ...row,
  id: row.id.toString(),
  userId: row.user_id ?? row.userId,
  target: row.target !== null ? Number(row.target) : 0,
  saved: row.saved !== null ? Number(row.saved) : 0,
});

const getLocalTransactions = (userId) => readLocalData().transactions
  .filter((row) => String(row.userId) === String(userId))
  .map(normalizeTransaction)
  .sort((a, b) => new Date(b.date) - new Date(a.date));

const getLocalBudgets = (userId) => readLocalData().budgets
  .filter((row) => String(row.userId) === String(userId))
  .map(normalizeBudget);

const getLocalGoals = (userId) => readLocalData().goals
  .filter((row) => String(row.userId) === String(userId))
  .map(normalizeGoal);

const createLocalTransaction = (transaction) => {
  const data = readLocalData();
  const record = {
    id: Date.now(),
    userId: transaction.userId,
    type: transaction.type || 'expense',
    title: transaction.title,
    category: transaction.category,
    amount: Number(transaction.amount),
    date: transaction.date,
    note: transaction.note || '',
    recurring: Boolean(transaction.recurring),
  };

  data.transactions.unshift(record);
  writeLocalData(data);
  return normalizeTransaction(record);
};

const updateLocalTransaction = (id, userId, update) => {
  const data = readLocalData();
  const index = data.transactions.findIndex((row) => String(row.id) === String(id) && String(row.userId) === String(userId));
  if (index === -1) return null;

  data.transactions[index] = {
    ...data.transactions[index],
    type: update.type,
    title: update.title,
    category: update.category,
    amount: update.amount,
    date: update.date,
    note: update.note,
    recurring: Boolean(update.recurring),
  };

  writeLocalData(data);
  return normalizeTransaction(data.transactions[index]);
};

const deleteLocalTransaction = (id, userId) => {
  const data = readLocalData();
  const nextTransactions = data.transactions.filter((row) => !(String(row.id) === String(id) && String(row.userId) === String(userId)));
  const deleted = nextTransactions.length !== data.transactions.length;
  data.transactions = nextTransactions;
  writeLocalData(data);
  return deleted;
};

const saveLocalBudgets = (userId, budgets) => {
  const data = readLocalData();
  data.budgets = data.budgets.filter((row) => String(row.userId) !== String(userId));
  data.budgets.push(...budgets.map((item) => ({
    id: Date.now() + Math.floor(Math.random() * 1000),
    userId,
    category: item.category,
    amount: item.amount,
    spent: item.spent || 0,
  })));
  writeLocalData(data);
};

const createLocalGoal = (goal) => {
  const data = readLocalData();
  const record = {
    id: Date.now(),
    userId: goal.userId,
    name: goal.name,
    target: goal.target,
    saved: goal.saved || 0,
    deadline: goal.deadline,
  };

  data.goals.unshift(record);
  writeLocalData(data);
  return normalizeGoal(record);
};

const updateLocalGoal = (id, userId, update) => {
  const data = readLocalData();
  const index = data.goals.findIndex((row) => String(row.id) === String(id) && String(row.userId) === String(userId));
  if (index === -1) return null;

  data.goals[index] = {
    ...data.goals[index],
    name: update.name,
    target: update.target,
    saved: update.saved,
    deadline: update.deadline,
  };

  writeLocalData(data);
  return normalizeGoal(data.goals[index]);
};

const deleteLocalGoal = (id, userId) => {
  const data = readLocalData();
  const nextGoals = data.goals.filter((row) => !(String(row.id) === String(id) && String(row.userId) === String(userId)));
  const deleted = nextGoals.length !== data.goals.length;
  data.goals = nextGoals;
  writeLocalData(data);
  return deleted;
};

const app = express();
app.use(cors());
app.use(express.json());
const frontendDir = path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendDir, { index: false }));
app.get('/', (req, res) => {
  res.sendFile(path.join(frontendDir, 'index.html'));
});

const getUserId = (req) => req.query.userId || req.body.userId || req.body?.user?.id;

app.get('/api/ping', (req, res) => res.json({ status: 'ok' }));

app.get('/api/auth/signin', async (req, res) => {
  const { email, pass } = req.query;
  if (!email || !pass) return res.status(400).json({ error: 'Missing email or password' });

  try {
    const { data, error } = await authClient.auth.signInWithPassword({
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
    const { data, error } = await authClient.auth.signUp({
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

app.get('/api/transactions', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.json([]);

  if (!dbClient) {
    return res.json(getLocalTransactions(userId));
  }

  try {
    const { data, error } = await dbClient
      .from('transactions')
      .select('*')
      .eq('user_id', userId)
      .order('date', { ascending: false });

    if (error) {
      if (isMissingTableError(error)) return res.json(getLocalTransactions(userId));
      return res.status(500).json({ error: error.message });
    }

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

  if (!dbClient) {
    return res.status(201).json(createLocalTransaction(transaction));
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

    const { data, error } = await dbClient
      .from('transactions')
      .insert(record)
      .select()
      .single();

    if (error) {
      if (isMissingTableError(error)) return res.status(201).json(createLocalTransaction(transaction));
      return res.status(500).json({ error: error.message });
    }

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

  if (!dbClient) {
    const updated = updateLocalTransaction(id, userId, update);
    if (!updated) return res.status(404).json({ error: 'Transaction not found' });
    return res.json(updated);
  }

  try {
    const { data, error } = await dbClient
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

    if (error) {
      if (isMissingTableError(error)) {
        const updated = updateLocalTransaction(id, userId, update);
        if (!updated) return res.status(404).json({ error: 'Transaction not found' });
        return res.json(updated);
      }
      return res.status(500).json({ error: error.message });
    }

    res.json(normalizeTransaction(data));
  } catch (error) {
    res.status(500).json({ error: 'Failed to update transaction' });
  }
});

app.delete('/api/transactions/:id', async (req, res) => {
  const id = req.params.id;
  const userId = getUserId(req);
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  if (!dbClient) {
    const deleted = deleteLocalTransaction(id, userId);
    if (!deleted) return res.status(404).json({ error: 'Transaction not found' });
    return res.json({ success: true });
  }

  try {
    const { error } = await dbClient
      .from('transactions')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      if (isMissingTableError(error)) {
        const deleted = deleteLocalTransaction(id, userId);
        if (!deleted) return res.status(404).json({ error: 'Transaction not found' });
        return res.json({ success: true });
      }
      return res.status(500).json({ error: error.message });
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete transaction' });
  }
});

app.get('/api/budgets', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.json([]);

  if (!dbClient) {
    return res.json(getLocalBudgets(userId));
  }

  try {
    const { data, error } = await dbClient
      .from('budgets')
      .select('*')
      .eq('user_id', userId);

    if (error) {
      if (isMissingTableError(error)) return res.json(getLocalBudgets(userId));
      return res.status(500).json({ error: error.message });
    }

    const budgets = data.map(normalizeBudget);

    res.json(budgets);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch budgets' });
  }
});

app.put('/api/budgets', async (req, res) => {
  const userId = req.query.userId || req.body.userId;
  if (!userId) return res.status(400).json({ error: 'Missing userId' });

  if (!dbClient) {
    saveLocalBudgets(userId, req.body || []);
    return res.json({ success: true });
  }

  try {
    // First delete existing budgets for this user
    const deleteResult = await dbClient
      .from('budgets')
      .delete()
      .eq('user_id', userId);

    if (deleteResult.error && !isMissingTableError(deleteResult.error)) {
      return res.status(500).json({ error: deleteResult.error.message });
    }

    // Then insert new budgets
    const budgetsToInsert = (req.body || []).map((item) => ({
      user_id: userId,
      category: item.category,
      amount: item.amount,
      spent: item.spent || 0,
    }));

    if (budgetsToInsert.length > 0) {
      const { error } = await dbClient
        .from('budgets')
        .insert(budgetsToInsert);

      if (error) {
        if (isMissingTableError(error)) {
          saveLocalBudgets(userId, req.body || []);
          return res.json({ success: true });
        }
        return res.status(500).json({ error: error.message });
      }
    }

    saveLocalBudgets(userId, req.body || []);

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update budgets' });
  }
});

app.get('/api/goals', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.json([]);

  if (!dbClient) {
    return res.json(getLocalGoals(userId));
  }

  try {
    const { data, error } = await dbClient
      .from('goals')
      .select('*')
      .eq('user_id', userId);

    if (error) {
      if (isMissingTableError(error)) return res.json(getLocalGoals(userId));
      return res.status(500).json({ error: error.message });
    }

    const goals = data.map(normalizeGoal);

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

  if (!dbClient) {
    return res.status(201).json(createLocalGoal(goal));
  }

  try {
    const record = {
      user_id: goal.userId,
      name: goal.name,
      target: goal.target,
      saved: goal.saved || 0,
      deadline: goal.deadline,
    };

    const { data, error } = await dbClient
      .from('goals')
      .insert(record)
      .select()
      .single();

    if (error) {
      if (isMissingTableError(error)) return res.status(201).json(createLocalGoal(goal));
      return res.status(500).json({ error: error.message });
    }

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

  if (!dbClient) {
    const updated = updateLocalGoal(id, userId, update);
    if (!updated) return res.status(404).json({ error: 'Goal not found' });
    return res.json(updated);
  }

  try {
    const { data, error } = await dbClient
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

    if (error) {
      if (isMissingTableError(error)) {
        const updated = updateLocalGoal(id, userId, update);
        if (!updated) return res.status(404).json({ error: 'Goal not found' });
        return res.json(updated);
      }
      return res.status(500).json({ error: error.message });
    }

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

  if (!dbClient) {
    const deleted = deleteLocalGoal(id, userId);
    if (!deleted) return res.status(404).json({ error: 'Goal not found' });
    return res.json({ success: true });
  }

  try {
    const { error } = await dbClient
      .from('goals')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      if (isMissingTableError(error)) {
        const deleted = deleteLocalGoal(id, userId);
        if (!deleted) return res.status(404).json({ error: 'Goal not found' });
        return res.json({ success: true });
      }
      return res.status(500).json({ error: error.message });
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete goal' });
  }
});

app.listen(PORT, () => {
  console.log(`Spendwise backend running on http://localhost:${PORT}`);
});
