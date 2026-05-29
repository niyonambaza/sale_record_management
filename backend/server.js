const express = require('express');
const mysql = require('mysql2');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const bodyParser = require('body-parser');
const cors = require('cors');

const app = express();


app.use(cors({
    origin: 'http://localhost:3000', 
    credentials: true 
}));

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));


app.use(session({
    secret: 'srms_secret_key_12345', 
    resave: false,
    saveUninitialized: false,
    cookie: { 
        maxAge: 60000 * 30,
        secure: false       
    }
}));


const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',      
    password: '',      
    database: 'srms'   
});

db.connect((err) => {
    if (err) {
        console.error('Database connection failed: ' + err.stack);
        return;
    }
    console.log('Connected to MySQL database srms');
});

function checkAuth(req, res, next) {
    if (req.session && req.session.userId) {
        return next();
    } else {
        return res.status(401).json({ error: "Unauthorized. Please log in first." });
    }
}


app.post('/api/register', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return res.status(400).json({ error: "Username and password are required" });
    }

    bcrypt.hash(password, 10, (err, hashedPassword) => {
        if (err) return res.status(500).json({ error: err.message });

        const sql = "INSERT INTO users (username, password) VALUES (?, ?)";
        db.query(sql, [username, hashedPassword], (queryErr, result) => {
            if (queryErr) {
                if (queryErr.code === 'ER_DUP_ENTRY') {
                    return res.status(400).json({ error: "Username already exists" });
                }
                return res.status(500).json({ error: queryErr.message });
            }
            res.status(201).json({ message: "User registered successfully!", userId: result.insertId });
        });
    });
});


app.post('/api/login', (req, res) => {
    const { username, password } = req.body;

    const sql = "SELECT * FROM users WHERE username = ?";
    db.query(sql, [username], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        if (results.length === 0) return res.status(401).json({ error: "Invalid username or password" });

        const user = results[0];

        bcrypt.compare(password, user.password, (bcryptErr, isMatch) => {
            if (bcryptErr) return res.status(500).json({ error: bcryptErr.message });
            if (!isMatch) return res.status(401).json({ error: "Invalid username or password" });

     
            req.session.userId = user.user_id;
            req.session.username = user.username;

            res.json({ message: "Login successful!", user: { id: user.user_id, username: user.username } });
        });
    });
});


app.post('/api/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) return res.status(500).json({ error: "Could not log out" });
        res.json({ message: "Logged out successfully" });
    });
});


app.post('/api/customers', checkAuth, (req, res) => {
    const { customerNumber, firstName, lastName, telephone, address } = req.body;
    const sql = "INSERT INTO customer (customerNumber, firstName, lastName, telephone, address) VALUES (?, ?, ?, ?, ?)";
    db.query(sql, [customerNumber, firstName, lastName, telephone, address], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({ message: "Customer created", customerNumber });
    });
});


app.get('/api/customers', checkAuth, (req, res) => {
    db.query("SELECT * FROM customer", (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});


app.post('/api/products', checkAuth, (req, res) => {
    const { productCode, productName, quantitySold, unitPrice } = req.body;
    const sql = "INSERT INTO product (productCode, productName, quantitySold, unitPrice) VALUES (?, ?, ?, ?)";
    db.query(sql, [productCode, productName, quantitySold, unitPrice], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({ message: "Product created", productCode });
    });
});


app.get('/api/products', checkAuth, (req, res) => {
    db.query("SELECT * FROM product", (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(results);
    });
});


app.post('/api/sales', checkAuth, (req, res) => {
    const { invoiceNumber, customerNumber, salesDate, paymentMethod, totalAmountPaid, items } = req.body;

    const saleSql = "INSERT INTO sale (invoiceNumber, customerNumber, salesDate, paymentMethod, totalAmountPaid) VALUES (?, ?, ?, ?, ?)";
    
    db.query(saleSql, [invoiceNumber, customerNumber, salesDate, paymentMethod, totalAmountPaid], (err, result) => {
        if (err) return res.status(500).json({ error: err.message });

        if (!items || items.length === 0) {
            return res.status(201).json({ message: "Sale recorded without items." });
        }

        let completedQueries = 0;
        let hasError = false;

        items.forEach((item) => {
            const itemSql = "INSERT INTO sale_product (invoiceNumber, productCode, quantity) VALUES (?, ?, ?)";
            db.query(itemSql, [invoiceNumber, item.productCode, item.quantity], (itemErr) => {
                if (itemErr && !hasError) {
                    hasError = true;
                    return res.status(500).json({ error: itemErr.message });
                }

                completedQueries++;
                if (completedQueries === items.length && !hasError) {
                    res.status(201).json({ message: "Sale and items recorded successfully!" });
                }
            });
        });
    });
});

app.get('/api/sales/:invoiceNumber', checkAuth, (req, res) => {
    const invoiceNumber = req.params.invoiceNumber;
    
    const sql = `
        SELECT s.invoiceNumber, s.salesDate, s.paymentMethod, s.totalAmountPaid, 
               c.firstName, c.lastName,
               p.productName, sp.quantity, p.unitPrice
        FROM sale s
        JOIN customer c ON s.customerNumber = c.customerNumber
        JOIN sale_product sp ON s.invoiceNumber = sp.invoiceNumber
        JOIN product p ON sp.productCode = p.productCode
        WHERE s.invoiceNumber = ?`;

    db.query(sql, [invoiceNumber], (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        if (results.length === 0) return res.status(404).json({ error: "Invoice not found" });
        res.json(results);
    });
});




app.get('/api/reports/daily', checkAuth, (req, res) => {
    const sql = `
        SELECT 
            COUNT(DISTINCT s.invoiceNumber) AS totalOrders,
            IFNULL(SUM(s.totalAmountPaid), 0) AS totalRevenue,
            IFNULL(SUM(sp.quantity), 0) AS totalItemsSold
        FROM sale s
        LEFT JOIN sale_product sp ON s.invoiceNumber = sp.invoiceNumber
        WHERE DATE(s.salesDate) = CURDATE()`;

    db.query(sql, (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ period: "Daily", data: results[0] });
    });
});


app.get('/api/reports/weekly', checkAuth, (req, res) => {
    const sql = `
        SELECT 
            COUNT(DISTINCT s.invoiceNumber) AS totalOrders,
            IFNULL(SUM(s.totalAmountPaid), 0) AS totalRevenue,
            IFNULL(SUM(sp.quantity), 0) AS totalItemsSold
        FROM sale s
        LEFT JOIN sale_product sp ON s.invoiceNumber = sp.invoiceNumber
        WHERE YEARWEEK(s.salesDate, 1) = YEARWEEK(CURDATE(), 1)`;

    db.query(sql, (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ period: "Weekly", data: results[0] });
    });
});


app.get('/api/reports/monthly', checkAuth, (req, res) => {
    const sql = `
        SELECT 
            COUNT(DISTINCT s.invoiceNumber) AS totalOrders,
            IFNULL(SUM(s.totalAmountPaid), 0) AS totalRevenue,
            IFNULL(SUM(sp.quantity), 0) AS totalItemsSold
        FROM sale s
        LEFT JOIN sale_product sp ON s.invoiceNumber = sp.invoiceNumber
        WHERE MONTH(s.salesDate) = MONTH(CURDATE()) 
          AND YEAR(s.salesDate) = YEAR(CURDATE())`;

    db.query(sql, (err, results) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ period: "Monthly", data: results[0] });
    });
});


app.get('/api/reports/system-summary', checkAuth, (req, res) => {
    const customerSql = "SELECT COUNT(*) AS totalCustomers FROM customer";
    const productSql = "SELECT COUNT(*) AS totalProducts FROM product";
    const salesSql = "SELECT COUNT(*) AS totalSalesRecorded, IFNULL(SUM(totalAmountPaid), 0) AS lifetimeRevenue FROM sale";

    db.query(customerSql, (err, customerRes) => {
        if (err) return res.status(500).json({ error: err.message });

        db.query(productSql, (err, productRes) => {
            if (err) return res.status(500).json({ error: err.message });

            db.query(salesSql, (err, salesRes) => {
                if (err) return res.status(500).json({ error: err.message });

                res.json({
                    totalCustomers: customerRes[0].totalCustomers,
                    totalProducts: productRes[0].totalProducts,
                    totalSalesRecorded: salesRes[0].totalSalesRecorded,
                    lifetimeRevenue: salesRes[0].lifetimeRevenue
                });
            });
        });
    });
});


const PORT = 5000;
app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});