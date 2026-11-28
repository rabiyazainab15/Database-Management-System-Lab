CREATE DATABASE SubQueryLabDB;
USE SubQueryLabDB;
CREATE TABLE Student (
    StudentID INT PRIMARY KEY,
    StudentName VARCHAR(50),
    Department VARCHAR(50),
    Marks INT
);
INSERT INTO Student VALUES
(1, 'Ali', 'Mathematics', 90),
(2, 'Sara', 'Computer Science', 95),
(3, 'Ahmed', 'Mathematics', 65),
(4, 'Ayesha', 'IT', 80),
(5, 'Usman', 'Computer Science', 70),
(6, 'Fatima', 'HR', 55),
(7, 'Hassan', 'IT', 88),
(8, 'Zainab', 'HR', 75);
SELECT *
FROM Student
WHERE Marks > (
    SELECT AVG(Marks)
    FROM Student
);
SELECT *
FROM Student
WHERE Marks = (
    SELECT MAX(Marks)
    FROM Student
);
SELECT *
FROM Student
WHERE Marks < (
    SELECT AVG(Marks)
    FROM Student
);
SELECT *
FROM Student
WHERE Department IN (
    SELECT Department
    FROM Student
    WHERE Marks > 85
);
SELECT DISTINCT S.Department
FROM Student S
WHERE EXISTS (
    SELECT 1
    FROM Student S2
    WHERE S2.Department = S.Department
      AND S2.Marks < 70
);
SELECT *
FROM Student S1
WHERE Marks > (
    SELECT AVG(S2.Marks)
    FROM Student S2
    WHERE S2.Department = S1.Department
);
SELECT *
FROM Student
WHERE Marks > ALL (
    SELECT Marks
    FROM Student
    WHERE Department = 'Mathematics'
);
SELECT *
FROM Student
WHERE Marks = (
    SELECT MIN(Marks)
    FROM Student
);