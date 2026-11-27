CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, telegram_id TEXT UNIQUE NOT NULL, username TEXT, name TEXT, name_search TEXT NOT NULL DEFAULT '',
  experience TEXT, club TEXT, registered_at INTEGER, consent INTEGER NOT NULL DEFAULT 0 CHECK(consent IN (0,1)),
  blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN (0,1)),
  state TEXT NOT NULL DEFAULT '', state_data TEXT NOT NULL DEFAULT '', rate_window INTEGER NOT NULL DEFAULT 0, rate_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE roles (name TEXT PRIMARY KEY);
INSERT INTO roles VALUES ('admin'), ('reviewer');
CREATE TABLE user_roles (
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, role TEXT REFERENCES roles(name),
  PRIMARY KEY (user_id, role)
);
CREATE TABLE courses (
  id TEXT PRIMARY KEY CHECK(id IN ('D','C','B','A','S')), seq INTEGER NOT NULL UNIQUE,
  title TEXT NOT NULL, pass_score INTEGER NOT NULL CHECK(pass_score BETWEEN 50 AND 100),
  exam_minutes INTEGER NOT NULL DEFAULT 45 CHECK(exam_minutes BETWEEN 5 AND 180)
);
CREATE TABLE sources (id TEXT PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL, checked TEXT NOT NULL);
CREATE TABLE lessons (
  id INTEGER PRIMARY KEY, course TEXT NOT NULL REFERENCES courses(id), title TEXT NOT NULL,
  body TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE lesson_sources (
  lesson_id INTEGER REFERENCES lessons(id) ON DELETE CASCADE, source_id TEXT REFERENCES sources(id),
  PRIMARY KEY (lesson_id,source_id)
);
CREATE TABLE lesson_progress (
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, lesson_id INTEGER REFERENCES lessons(id),
  completed_at INTEGER NOT NULL, PRIMARY KEY (user_id,lesson_id)
);
CREATE TABLE practical_tasks (
  id INTEGER PRIMARY KEY, course TEXT NOT NULL REFERENCES courses(id), title TEXT NOT NULL, prompt TEXT NOT NULL
);
CREATE TABLE questions (
  id INTEGER PRIMARY KEY, course TEXT NOT NULL REFERENCES courses(id), kind TEXT NOT NULL CHECK(kind IN ('single','multi','case','open')),
  prompt TEXT NOT NULL, guidance TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
);
CREATE TABLE question_options (
  question_id INTEGER REFERENCES questions(id) ON DELETE CASCADE, ordinal INTEGER NOT NULL,
  label TEXT NOT NULL, correct INTEGER NOT NULL CHECK(correct IN (0,1)), PRIMARY KEY (question_id,ordinal)
);
CREATE TABLE submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES practical_tasks(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending','claimed','approved','revision')),
  reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at INTEGER NOT NULL, submitted_at INTEGER,
  CHECK(reviewer_id IS NULL OR reviewer_id <> user_id)
);
CREATE UNIQUE INDEX submission_open ON submissions(user_id,task_id) WHERE status IN ('draft','pending','claimed','approved');
CREATE TABLE submission_parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  update_id INTEGER NOT NULL UNIQUE, body TEXT, file_kind TEXT CHECK(file_kind IN ('photo','document')), file_id TEXT,
  CHECK(body IS NOT NULL OR file_id IS NOT NULL), CHECK((file_id IS NULL) = (file_kind IS NULL))
);
CREATE TABLE exam_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course TEXT NOT NULL REFERENCES courses(id),
  status TEXT NOT NULL CHECK(status IN ('active','pending','claimed','passed','failed')),
  started_at INTEGER NOT NULL, deadline INTEGER NOT NULL, finished_at INTEGER,
  pass_score INTEGER NOT NULL, theory INTEGER, practical INTEGER, total REAL, feedback TEXT,
  reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL, CHECK(reviewer_id IS NULL OR reviewer_id<>user_id)
);
CREATE UNIQUE INDEX exam_one_open ON exam_attempts(user_id,course) WHERE status IN ('active','pending','claimed');
CREATE TABLE exam_answers (
  attempt_id INTEGER REFERENCES exam_attempts(id) ON DELETE CASCADE, position INTEGER NOT NULL,
  question_id INTEGER NOT NULL REFERENCES questions(id), kind TEXT NOT NULL, prompt TEXT NOT NULL,
  options TEXT NOT NULL, answer_key TEXT NOT NULL, guidance TEXT NOT NULL, answer TEXT, points INTEGER,
  PRIMARY KEY (attempt_id,position)
);
CREATE TABLE reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  submission_id INTEGER REFERENCES submissions(id) ON DELETE CASCADE,
  attempt_id INTEGER REFERENCES exam_attempts(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 100), criteria TEXT, comment TEXT NOT NULL, created_at INTEGER NOT NULL,
  CHECK((submission_id IS NULL) <> (attempt_id IS NULL)), UNIQUE(submission_id), UNIQUE(attempt_id)
);
CREATE TABLE licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course TEXT NOT NULL REFERENCES courses(id), holder TEXT NOT NULL, holder_search TEXT NOT NULL DEFAULT '', issued_at INTEGER NOT NULL,
  theory INTEGER NOT NULL, practical INTEGER NOT NULL, total REAL NOT NULL, reviewer TEXT NOT NULL, reviewer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'valid' CHECK(status IN ('valid','revoked')), manual_reason TEXT,
  UNIQUE(user_id,course)
);
CREATE TABLE appeals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id INTEGER NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','closed')), resolution TEXT,
  created_at INTEGER NOT NULL, UNIQUE(user_id,attempt_id)
);
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL, target TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE processed_updates (update_id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0);
CREATE TABLE user_locks (telegram_id TEXT PRIMARY KEY, token TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE publication_outbox (
  license_id INTEGER PRIMARY KEY REFERENCES licenses(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','uncertain','cancelled')),
  next_at INTEGER NOT NULL, started_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, channel TEXT, message_id INTEGER,
  last_error TEXT
);
CREATE INDEX lesson_by_course ON lessons(course,active);
CREATE INDEX question_by_course ON questions(course,active,kind);
CREATE INDEX exam_history ON exam_attempts(user_id,course,id DESC);
CREATE INDEX exam_queue ON exam_attempts(status,deadline,id);
CREATE INDEX submission_queue ON submissions(status,id);
CREATE INDEX notification_by_user ON notifications(user_id,seen,id);
CREATE INDEX registry_lookup ON licenses(course,holder_search,id);
CREATE INDEX publication_queue ON publication_outbox(status,next_at);
CREATE TRIGGER exam_issue AFTER UPDATE OF status ON exam_attempts
WHEN NEW.status='passed' AND OLD.status<>'passed'
BEGIN
  INSERT INTO licenses(user_id,course,holder,holder_search,issued_at,theory,practical,total,reviewer,reviewer_id)
    SELECT NEW.user_id,NEW.course,u.name,u.name_search,NEW.finished_at,NEW.theory,NEW.practical,NEW.total,r.name,r.id
    FROM users u JOIN users r ON r.id=NEW.reviewer_id WHERE u.id=NEW.user_id
    ON CONFLICT(user_id,course) DO NOTHING;
END;
CREATE TRIGGER queue_publication AFTER INSERT ON licenses
WHEN (SELECT consent FROM users WHERE id=NEW.user_id)=1
BEGIN
  INSERT INTO publication_outbox(license_id,next_at) VALUES(NEW.id,NEW.issued_at);
END;
CREATE TRIGGER release_review_roles AFTER DELETE ON user_roles WHEN OLD.role='reviewer'
BEGIN
  UPDATE submissions SET status='pending',reviewer_id=NULL WHERE status='claimed' AND reviewer_id=OLD.user_id;
  UPDATE exam_attempts SET status='pending',reviewer_id=NULL WHERE status='claimed' AND reviewer_id=OLD.user_id;
END;
CREATE TRIGGER release_review_deleted BEFORE DELETE ON users
BEGIN
  UPDATE submissions SET status='pending',reviewer_id=NULL WHERE status='claimed' AND reviewer_id=OLD.id;
  UPDATE exam_attempts SET status='pending',reviewer_id=NULL WHERE status='claimed' AND reviewer_id=OLD.id;
END;
