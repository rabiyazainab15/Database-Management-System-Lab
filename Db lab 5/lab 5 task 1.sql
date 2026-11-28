CREATE DATABASE UniversityDB;
CREATE TABLE Departments (
    dept_id INT PRIMARY KEY,
    dept_name VARCHAR(50),
    budget DECIMAL(12,2),
    location VARCHAR(50)
);
CREATE TABLE Student (
    student_id INT PRIMARY KEY,
    student_name VARCHAR(100),
    gender VARCHAR(10),
    age INT,
    semester INT,
    marks INT,
    cgpa DECIMAL(3,2),
    scholarship DECIMAL(10,2),
    dept_id INT,
    FOREIGN KEY (dept_id) REFERENCES Departments(dept_id)
);
SELECT dept_id, COUNT(*) AS TotalStudents
FROM Students
GROUP BY dept_id;
