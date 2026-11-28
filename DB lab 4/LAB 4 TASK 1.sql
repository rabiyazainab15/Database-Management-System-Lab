CREATE DATABASE CompanyDB;
USE CompanyDB;
USE CompanyDB;
CREATE TABLE employees (
employeeID INT PRIMARY KEY,
 employeeName VARCHAR(50),
 department VARCHAR (50),
 salary INT ,
 City VARCHAR(50)
 );
 INSERT INTO employees (employeeID, employeeName, department,salary, City)
 VALUES
 (101, 'Rabiya', 'IT', 1000000, 'Islamabad'),
(102, 'Talha', 'IT', 250000, 'Rawalpindi'),
(103, 'Suleman', 'IT', 260000, 'Lahore'),
(104, 'Sajid', 'IT', 370000 , 'Peshawar'),
(105, 'Amina', 'DPT', 370000 , 'Faislabad'),
(106, 'Fatima', 'MLT', 400000, 'Karachi'),
(107, 'Iqra', 'BDS',800000, 'Peshawar'),
(108, 'Ayesha', 'MBBS', 600000 , 'Kashmir');
SELECT * FROM employees;
SELECT employeeName, department, salary FROM employees;
SELECT * FROM employees
WHERE salary > 70000;
SELECT * FROM employees
WHERE department = 'IT';
SELECT * FROM employees
ORDER BY salary DESC;
